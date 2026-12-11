import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildRepoContext } from "../src/context/builder";
import { runCanary } from "../src/pentest/canary";
import type { DnsLookup } from "../src/pentest/live/email";
import { proveOwnership, siteToken, WELL_KNOWN_PATH } from "../src/pentest/live/ownership";
import { discoverParams, runProbeTier } from "../src/pentest/live/probes";
import { runActivePentest } from "../src/pentest/runner";

const store = () => join(mkdtempSync(join(tmpdir(), "gantry-own-")), "site-tokens.json");
const noDns: DnsLookup = {
  resolveTxt: async () => {
    throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });
  },
  resolveMx: async () => [],
  hasAddress: async () => false,
};
const txtDns = (records: Record<string, string>): DnsLookup => ({
  ...noDns,
  resolveTxt: async (name) => {
    if (!records[name]) throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });
    return [[records[name]]];
  },
});

function mockFetch(routes: Record<string, { status?: number; body?: string }>) {
  const seen: string[] = [];
  const spy = spyOn(globalThis, "fetch").mockImplementation((async (input: string | URL | Request) => {
    const url = String(input);
    seen.push(url);
    const r = routes[url];
    if (!r) return new Response("not found", { status: 404 });
    return new Response(r.body ?? "", { status: r.status ?? 200 });
  }) as typeof fetch);
  return { seen, spy };
}
afterEach(() => (globalThis.fetch as unknown as { mockRestore?: () => void }).mockRestore?.());

describe("ownership proof", () => {
  test("a token is made once per host, kept private on disk, and overridable for CI", () => {
    const path = store();
    const a = siteToken("App.Example", { storePath: path });
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(siteToken("app.example", { storePath: path })).toBe(a);
    expect(siteToken("other.example", { storePath: path })).not.toBe(a);
    expect(JSON.parse(readFileSync(path, "utf8"))["app.example"]).toBe(a);
    expect(statSync(path).mode & 0o077).toBe(0);
    expect(siteToken("app.example", { storePath: path, token: " ci-token " })).toBe("ci-token");
  });

  test("loopback is always allowed; a remote host needs the file or a DNS TXT record", async () => {
    const path = store();
    expect(await proveOwnership(new URL("http://127.0.0.1:3000"), { storePath: path })).toEqual({ proven: true, via: "loopback" });

    mockFetch({});
    const no = await proveOwnership(new URL("https://app.example"), { storePath: path, dns: noDns });
    expect(no.proven).toBe(false);
    if (no.proven) return;
    expect(no.instructions).toContain(`https://app.example${WELL_KNOWN_PATH}`);
    expect(no.instructions).toContain(`gantry-verify=${no.token}`);
    expect(no.instructions).toContain("_gantry-verify.app.example");

    // Someone else's token in the file doesn't count.
    mockFetch({ [`https://app.example${WELL_KNOWN_PATH}`]: { body: "gantry-verify=someone-elses-token\n" } });
    expect((await proveOwnership(new URL("https://app.example"), { storePath: path, dns: noDns })).proven).toBe(false);

    mockFetch({ [`https://app.example${WELL_KNOWN_PATH}`]: { body: `# gantry\ngantry-verify=${no.token}\n` } });
    expect(await proveOwnership(new URL("https://app.example/x"), { storePath: path, dns: noDns })).toEqual({
      proven: true,
      via: `https://app.example${WELL_KNOWN_PATH}`,
    });

    // DNS on the registrable domain covers subdomains.
    mockFetch({});
    const sub = siteToken("api.app.example", { storePath: path });
    const viaDns = await proveOwnership(new URL("https://api.app.example"), {
      storePath: path,
      dns: txtDns({ "_gantry-verify.app.example": `gantry-verify=${sub}` }),
    });
    expect(viaDns).toEqual({ proven: true, via: "DNS TXT _gantry-verify.app.example" });
  });

  test("canary --probe and attack --allow-remote refuse an unproven site before probing anything", async () => {
    const path = store();
    const { seen } = mockFetch({});
    await expect(runCanary("https://app.example", { probe: true, dns: noDns, ownership: { storePath: path } })).rejects.toThrow(/hasn't proven/);
    expect(seen).toEqual([`https://app.example${WELL_KNOWN_PATH}`]);

    const ctx = await buildRepoContext("fixtures/clean-saas", { config: { offline: true } });
    seen.length = 0;
    await expect(runActivePentest(ctx, { target: "https://app.example", allowRemote: true, ownership: { storePath: path, dns: noDns } })).rejects.toThrow(
      /hasn't proven/,
    );
    expect(seen).toEqual([`https://app.example${WELL_KNOWN_PATH}`]);
    // Without --allow-remote the old guard still refuses outright.
    await expect(runActivePentest(ctx, { target: "https://app.example" })).rejects.toThrow(/non-local/);
  });
});

describe("probe tier (CAN-11..15) against a local server", () => {
  let vuln: ReturnType<typeof Bun.serve>;
  let clean: ReturnType<typeof Bun.serve>;
  /** Copied on arrival: Bun reuses a Request's headers once the handler returns. */
  const requests: Array<{ method: string; ua: string | null; cookie: string | null; auth: string | null }> = [];
  const html = (b: string, status = 200) => new Response(`<!doctype html><html><body>${b}</body></html>`, { status, headers: { "content-type": "text/html" } });
  beforeAll(() => {
    vuln = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req) {
        requests.push({ method: req.method, ua: req.headers.get("user-agent"), cookie: req.headers.get("cookie"), auth: req.headers.get("authorization") });
        const u = new URL(req.url);
        switch (u.pathname) {
          case "/":
            return html(`<a href="/search?q=shoes&page=2">search</a><a href="/out?url=/home">out</a><form action="/find"><input name="term"></form>`);
          case "/.env":
            return new Response("DATABASE_URL=postgres://u:supersecret@db/x\nSTRIPE_SECRET_KEY=sk_live_abc\n");
          case "/.git/HEAD":
            return new Response("ref: refs/heads/main\n");
          case "/search":
            return html(`Results for ${u.searchParams.get("q")}`);
          case "/find":
            return html(`You searched ${(u.searchParams.get("term") ?? "").replace(/</g, "&lt;")}`);
          case "/out":
          case "/login":
            return (u.searchParams.get("url") ?? u.searchParams.get("next"))
              ? new Response(null, { status: 302, headers: { location: (u.searchParams.get("url") ?? u.searchParams.get("next")) as string } })
              : html("login");
          case "/graphql":
            return Response.json({ data: { __schema: { queryType: { name: "Query" }, types: [{ name: "User" }] } } });
        }
        if (u.pathname.startsWith("/api/"))
          return new Response("TypeError: Cannot read properties of undefined\n    at handler (/app/src/routes/api.ts:12:7)", { status: 500 });
        return html("Not found", 404);
      },
    });
    // Catch-all SPA: 200 HTML for every path, escapes everything. Must produce no findings.
    clean = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (req) => html(`<a href="/s?q=1">s</a> ${new URL(req.url).search.replace(/[<>"']/g, "")}`) });
  });
  afterAll(() => {
    vuln.stop(true);
    clean.stop(true);
  });

  test("finds exposed files, a stack trace, an open redirect, reflected input and introspection, without leaking values", async () => {
    requests.length = 0;
    const r = await runCanary(`http://127.0.0.1:${vuln.port}/`, { probe: true, probeDelayMs: 0 });
    const byId = Object.fromEntries(r.findings.map((f) => [f.ruleId, f]));
    expect(r.mode).toBe("probe");
    expect(r.probe?.ownership).toBe("loopback");
    expect(byId["CAN-11"].severity).toBe("CRITICAL");
    expect(byId["CAN-11"].title).toContain("environment file");
    expect(byId["CAN-11"].title).toContain("git repository");
    expect(byId["CAN-11"].evidence).toContain("DATABASE_URL, STRIPE_SECRET_KEY");
    expect(JSON.stringify(r)).not.toContain("supersecret");
    expect(JSON.stringify(r)).not.toContain("sk_live_abc");
    expect(byId["CAN-12"].evidence).toContain("Node.js stack trace");
    expect(byId["CAN-13"].evidence).toContain("/out?url=");
    expect(byId["CAN-14"].evidence).toContain("/search");
    expect(byId["CAN-14"].evidence).not.toContain("/find"); // escaped output isn't reported
    expect(byId["CAN-15"].severity).toBe("HIGH");

    const probeReqs = requests.filter((q) => q.ua?.startsWith("gantry-canary/"));
    expect(probeReqs.length).toBe(r.probe?.requests ?? -1);
    expect(probeReqs.length).toBeLessThanOrEqual(60);
    for (const q of requests) {
      expect(q.method).toBe("GET");
      expect(q.cookie).toBeNull();
      expect(q.auth).toBeNull();
    }
  });

  test("a catch-all SPA that escapes input gives no probe findings", async () => {
    const r = await runCanary(`http://127.0.0.1:${clean.port}/`, { probe: true, probeDelayMs: 0 });
    // Active probe tier only (CAN-11..19, 24); the passive/recon rules (20-23) are checked elsewhere.
    const activeTier = (id: string) => {
      const n = Number(id.slice(4));
      return n >= 11 && n !== 20 && n !== 21 && n !== 22 && n !== 23;
    };
    expect(r.findings.filter((f) => activeTier(f.ruleId))).toEqual([]);
    expect(r.skipped.filter(activeTier)).toEqual([]);
  });

  test("the request budget is enforced and reported", async () => {
    const r = await runProbeTier(new URL(`http://127.0.0.1:${clean.port}/`), "", { userAgent: "t", delayMs: 0, maxRequests: 5 });
    expect(r.requests).toBe(5);
    expect(r.skipped.length).toBeGreaterThan(0);
    expect(r.notices.join(" ")).toContain("Stopped after 5");
  });

  test("param discovery keeps same-origin links and GET forms only", () => {
    const base = new URL("https://app.example/");
    const found = discoverParams(
      `<a href="/a?x=1&amp;y=2">a</a><a href="https://other.example/b?z=1">b</a><form method="post" action="/c"><input name="p"></form><form action="/d"><input name="q"></form>`,
      base,
    );
    expect(found).toEqual([
      { path: "/a", params: ["x", "y"] },
      { path: "/d", params: ["q"] },
    ]);
  });
});
