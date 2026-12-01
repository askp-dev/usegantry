import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { frameAncestors, main, readTlsCertificate, renderCanaryText, runCanary, type TlsInfo } from "../src/pentest/canary";

const NOW = new Date("2026-12-01T12:00:00Z");
const inDays = (d: number) => new Date(NOW.getTime() + d * 86_400_000).toUTCString();
const tlsOk =
  (days = 80): (() => Promise<TlsInfo>) =>
  async () => ({ authorized: true, validTo: inDays(days), issuer: "Let's Encrypt", subject: "app.example" });
const GOOD = {
  "strict-transport-security": "max-age=63072000; includeSubDomains",
  "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
};

/** Answer by URL from a table; anything unlisted is a connection error (port closed). */
function mockFetch(routes: Record<string, { status?: number; headers?: Record<string, string> }>) {
  const seen: Array<{ url: string; init?: RequestInit }> = [];
  const spy = spyOn(globalThis, "fetch").mockImplementation((async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, init });
    const r = routes[url];
    if (!r) throw new TypeError(`connect ECONNREFUSED ${url}`);
    return new Response("<html></html>", { status: r.status ?? 200, headers: r.headers ?? {} });
  }) as typeof fetch);
  return { seen, spy };
}
afterEach(() => (globalThis.fetch as unknown as { mockRestore?: () => void }).mockRestore?.());

const ids = (r: Awaited<ReturnType<typeof runCanary>>) => r.findings.map((f) => `${f.ruleId}:${f.severity}`).sort();

describe("runCanary on a production-style https site", () => {
  test("clean site: no findings, only GETs with no credentials", async () => {
    const { seen } = mockFetch({
      "https://app.example/": { headers: GOOD },
      "http://app.example/": { status: 301, headers: { location: "https://app.example/" } },
    });
    const r = await runCanary("https://app.example", { now: NOW, readTls: tlsOk() });
    expect(r.findings).toEqual([]);
    expect(r.tls?.daysLeft).toBe(80);
    expect(r.headers["strict-transport-security"]).toBe(GOOD["strict-transport-security"]);
    for (const s of seen) {
      expect(s.init?.method ?? "GET").toBe("GET");
      expect(s.init?.body).toBeUndefined();
      expect(Object.keys((s.init?.headers as Record<string, string>) ?? {})).toEqual([]);
    }
  });

  test("drift: missing HSTS/CSP/frame headers, http served, cert expiring", async () => {
    mockFetch({ "https://app.example/": {}, "http://app.example/": {} });
    const r = await runCanary("https://app.example/", { now: NOW, readTls: tlsOk(5) });
    expect(ids(r)).toEqual(["CAN-01:HIGH", "CAN-02:HIGH", "CAN-03:HIGH", "CAN-04:MEDIUM", "CAN-05:MEDIUM"]);
    for (const f of r.findings) {
      expect(f.evidence.length).toBeGreaterThan(0);
      expect(f.impact.length).toBeGreaterThan(0);
      expect(f.agentRemediationPrompt.length).toBeGreaterThan(0);
      expect(f.pillar).toBe("SECURITY");
    }
  });

  test("certificate thresholds: expired and untrusted are critical, under --min-days is medium", async () => {
    const routes = { "https://app.example/": { headers: GOOD }, "http://app.example/": { status: 308, headers: { location: "https://app.example/" } } };
    mockFetch(routes);
    expect(ids(await runCanary("https://app.example", { now: NOW, readTls: tlsOk(-2) }))).toEqual(["CAN-01:CRITICAL"]);
    expect(ids(await runCanary("https://app.example", { now: NOW, readTls: tlsOk(15) }))).toEqual(["CAN-01:MEDIUM"]);
    expect(ids(await runCanary("https://app.example", { now: NOW, readTls: tlsOk(15), minDays: 10 }))).toEqual([]);
    const untrusted = async (): Promise<TlsInfo> => ({
      authorized: false,
      authorizationError: "Hostname/IP does not match certificate's altnames",
      validTo: inDays(60),
    });
    const r = await runCanary("https://app.example", { now: NOW, readTls: untrusted });
    expect(ids(r)).toEqual(["CAN-01:CRITICAL"]);
    expect(r.findings[0].blocking).toBe(true);
  });

  test("HSTS switched off or too short", async () => {
    const plain = { status: 301, headers: { location: "https://app.example/" } };
    mockFetch({ "https://app.example/": { headers: { ...GOOD, "strict-transport-security": "max-age=0" } }, "http://app.example/": plain });
    expect(ids(await runCanary("https://app.example", { now: NOW, readTls: tlsOk() }))).toEqual(["CAN-03:HIGH"]);
    mockFetch({ "https://app.example/": { headers: { ...GOOD, "strict-transport-security": "max-age=86400" } }, "http://app.example/": plain });
    const r = await runCanary("https://app.example", { now: NOW, readTls: tlsOk() });
    expect(ids(r)).toEqual(["CAN-03:MEDIUM"]);
    expect(r.findings[0].title).toContain("1 day");
  });

  test("report-only CSP doesn't count; X-Frame-Options covers framing", async () => {
    const { "content-security-policy": _, ...noCsp } = GOOD;
    mockFetch({
      "https://app.example/": { headers: { ...noCsp, "content-security-policy-report-only": "default-src 'self'", "x-frame-options": "SAMEORIGIN" } },
      "http://app.example/": { status: 301, headers: { location: "https://app.example/" } },
    });
    const r = await runCanary("https://app.example", { now: NOW, readTls: tlsOk() });
    expect(ids(r)).toEqual(["CAN-04:MEDIUM"]);
    expect(r.findings[0].evidence).toContain("Report-Only");
  });

  test("follows same-site redirects to the page it checks, stops at another site", async () => {
    mockFetch({
      "https://app.example/": { status: 301, headers: { location: "https://www.app.example/home" } },
      "https://www.app.example/home": { headers: GOOD },
      "http://app.example/": { status: 301, headers: { location: "https://app.example/" } },
    });
    const r = await runCanary("https://app.example", { now: NOW, readTls: tlsOk() });
    expect(r.finalUrl).toBe("https://www.app.example/home");
    expect(r.findings).toEqual([]);

    mockFetch({
      "https://app.example/": { status: 302, headers: { location: "https://login.othersite.example/" } },
      "http://app.example/": { status: 301, headers: { location: "https://app.example/" } },
    });
    const off = await runCanary("https://app.example", { now: NOW, readTls: tlsOk() });
    expect(off.notices.join(" ")).toContain("another site");
    expect(off.finalUrl).toBe("https://app.example/");

    // A parent domain is another site, above all across a public suffix like github.io.
    mockFetch({
      "https://tenant.github.io/": { status: 301, headers: { location: "https://github.io/" } },
      "https://github.io/": { headers: GOOD },
      "http://tenant.github.io/": { status: 301, headers: { location: "https://tenant.github.io/" } },
    });
    const parent = await runCanary("https://tenant.github.io", { now: NOW, readTls: tlsOk() });
    expect(parent.finalUrl).toBe("https://tenant.github.io/");
    expect(parent.notices.join(" ")).toContain("another site");

    // A host under the original one is still the same site.
    mockFetch({
      "https://app.example/": { status: 301, headers: { location: "https://eu.app.example/" } },
      "https://eu.app.example/": { headers: GOOD },
      "http://app.example/": { status: 301, headers: { location: "https://app.example/" } },
    });
    expect((await runCanary("https://app.example", { now: NOW, readTls: tlsOk() })).finalUrl).toBe("https://eu.app.example/");
  });

  test("frame-ancestors is parsed: `*` or a bare scheme allows any site and overrides X-Frame-Options", async () => {
    expect(frameAncestors("default-src 'self'; frame-ancestors 'none'")).toMatchObject({ present: true, restrictive: true });
    expect(frameAncestors("frame-ancestors 'self' https://partner.example")).toMatchObject({ present: true, restrictive: true });
    expect(frameAncestors("frame-ancestors *")).toMatchObject({ present: true, restrictive: false });
    expect(frameAncestors("frame-ancestors https:")).toMatchObject({ present: true, restrictive: false });
    expect(frameAncestors("default-src 'self'; report-uri https://r.example/frame-ancestors")).toMatchObject({ present: false });
    expect(frameAncestors("default-src 'self', frame-ancestors 'none'")).toMatchObject({ present: true, restrictive: true });
    expect(frameAncestors(null)).toMatchObject({ present: false, restrictive: false });

    const route = (headers: Record<string, string>) =>
      mockFetch({
        "https://app.example/": { headers: { ...GOOD, ...headers } },
        "http://app.example/": { status: 301, headers: { location: "https://app.example/" } },
      });
    route({ "content-security-policy": "default-src 'self'; frame-ancestors *", "x-frame-options": "DENY" });
    const star = await runCanary("https://app.example", { now: NOW, readTls: tlsOk() });
    expect(ids(star)).toEqual(["CAN-05:MEDIUM"]);
    expect(star.findings[0].title).toContain("allows any site");

    route({ "content-security-policy": "default-src 'self'; report-uri https://r.example/frame-ancestors" });
    expect(ids(await runCanary("https://app.example", { now: NOW, readTls: tlsOk() }))).toEqual(["CAN-05:MEDIUM"]);

    route({ "content-security-policy": "default-src 'self'; report-uri https://r.example/frame-ancestors", "x-frame-options": "DENY" });
    expect(ids(await runCanary("https://app.example", { now: NOW, readTls: tlsOk() }))).toEqual([]);
  });

  test("plain-http public site is critical; closed port 80 is fine", async () => {
    mockFetch({ "http://app.example/": { headers: GOOD } });
    const r = await runCanary("http://app.example", { now: NOW, readTls: tlsOk() });
    expect(ids(r)).toEqual(["CAN-02:CRITICAL"]);

    mockFetch({ "https://app.example/": { headers: GOOD } });
    const closed = await runCanary("https://app.example", { now: NOW, readTls: tlsOk() });
    expect(closed.findings).toEqual([]);
    expect(closed.notices.join(" ")).toContain("did not answer");
    expect(closed.skipped).toEqual([]);
  });

  test("an error page is still checked, with a notice saying so", async () => {
    mockFetch({
      "https://app.example/": { status: 503, headers: GOOD },
      "http://app.example/": { status: 301, headers: { location: "https://app.example/" } },
    });
    const r = await runCanary("https://app.example", { now: NOW, readTls: tlsOk() });
    expect(r.findings).toEqual([]);
    expect(r.status).toBe(503);
    expect(r.notices.join(" ")).toContain("answered 503");
  });

  test("unreachable site reports an error instead of findings", async () => {
    mockFetch({});
    const r = await runCanary("https://down.example", { now: NOW, readTls: tlsOk() });
    expect(r.error).toContain("did not answer");
    expect(r.findings).toEqual([]);

    const noTls = async (): Promise<TlsInfo> => {
      throw new Error("connect ECONNREFUSED");
    };
    const dead = await runCanary("https://down.example", { now: NOW, readTls: noTls });
    expect(dead.error).toContain("did not answer");
    expect(dead.findings).toEqual([]);
    expect(dead.skipped).toEqual([]);
  });

  test("a broken certificate that makes the page fail to load is CAN-01, not 'unreachable'", async () => {
    mockFetch({}); // fetch rejects the handshake, as it does for an expired or self-signed certificate
    const expired = await runCanary("https://app.example", { now: NOW, readTls: tlsOk(-3) });
    expect(expired.error).toBeUndefined();
    expect(ids(expired)).toEqual(["CAN-01:CRITICAL"]);
    expect(expired.skipped).toEqual(["CAN-02", "CAN-03", "CAN-04", "CAN-05"]);
    expect(expired.notices.join(" ")).toContain("only the certificate was checked");
    expect(renderCanaryText(expired)).toContain("CAN-04 not checked");

    const mismatch = async (): Promise<TlsInfo> => ({ authorized: false, authorizationError: "ERR_TLS_CERT_ALTNAME_INVALID", validTo: inDays(40) });
    expect(ids(await runCanary("https://app.example", { now: NOW, readTls: mismatch }))).toEqual(["CAN-01:CRITICAL"]);

    // A certificate that is merely close to expiry doesn't explain the failure, so it stays an error.
    const soon = await runCanary("https://app.example", { now: NOW, readTls: tlsOk(5) });
    expect(soon.error).toContain("did not answer");
    expect(soon.findings).toEqual([]);
  });

  test("rejects non-http URLs and URLs with credentials", async () => {
    await expect(runCanary("ftp://app.example")).rejects.toThrow(/http/);
    await expect(runCanary("https://user:pw@app.example")).rejects.toThrow(/password/);
    await expect(runCanary("not a url")).rejects.toThrow(/Invalid/);
  });
});

describe("runCanary against a live local server", () => {
  let server: ReturnType<typeof Bun.serve>;
  let headers: Record<string, string> = {};
  beforeAll(() => {
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("<html></html>", { headers }) });
  });
  afterAll(() => server.stop(true));

  test("local http: header checks run, TLS/HSTS skipped with a notice", async () => {
    headers = {};
    const r = await runCanary(`http://127.0.0.1:${server.port}/`);
    expect(ids(r)).toEqual(["CAN-04:MEDIUM", "CAN-05:MEDIUM"]);
    expect(r.notices.join(" ")).toContain("TLS, HTTPS and HSTS checks skipped");
    expect(r.skipped.sort()).toEqual(["CAN-01", "CAN-02", "CAN-03"]);
    expect(renderCanaryText(r)).toContain("CAN-03 not checked");
    expect(renderCanaryText(r)).not.toContain("✓ CAN-01");
    headers = { "content-security-policy": "default-src 'self'; frame-ancestors 'none'", "x-content-type-options": "nosniff" };
    expect((await runCanary(`http://127.0.0.1:${server.port}/`)).findings).toEqual([]);
  });

  test("CLI: --json output, exit 0 with only MEDIUM findings, 2 on a bad URL", async () => {
    headers = {};
    const out: string[] = [];
    const write = spyOn(process.stdout, "write").mockImplementation(((s: string) => out.push(s) && true) as typeof process.stdout.write);
    const err = spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await main({ target: `http://127.0.0.1:${server.port}`, flags: { json: true } })).toBe(0);
      const json = JSON.parse(out.join(""));
      expect(json.tool).toBe("gantry-canary");
      expect(json.findings.length).toBe(2);
      expect(await main({ target: "ftp://x", flags: {} })).toBe(2);
      expect(await main({ target: "", flags: {} })).toBe(2);
      expect(await main({ target: "http://127.0.0.1:1", flags: { "min-days": "soon" } })).toBe(2);
    } finally {
      write.mockRestore();
      err.mockRestore();
    }
  });

  test("CLI exits 1 on a HIGH finding", async () => {
    mockFetch({ "https://app.example/": {}, "http://app.example/": { status: 301, headers: { location: "https://app.example/" } } });
    const write = spyOn(process.stdout, "write").mockImplementation((() => true) as typeof process.stdout.write);
    try {
      // No HSTS on https → CAN-03 HIGH. The TLS handshake to app.example fails offline, which is only a notice.
      expect(await main({ target: "https://app.example", flags: {} })).toBe(1);
    } finally {
      write.mockRestore();
    }
  });
});

const hasOpenssl = spawnSync("openssl", ["version"]).status === 0;
describe.skipIf(!hasOpenssl)("readTlsCertificate", () => {
  test("reads expiry and issuer from a real handshake, even when the cert isn't trusted", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gantry-canary-"));
    const gen = spawnSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "10",
        "-subj",
        "/O=Gantry Test CA/CN=localhost",
        "-keyout",
        join(dir, "k.pem"),
        "-out",
        join(dir, "c.pem"),
      ],
      { stdio: "ignore" },
    );
    expect(gen.status).toBe(0);
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls: { key: readFileSync(join(dir, "k.pem"), "utf8"), cert: readFileSync(join(dir, "c.pem"), "utf8") },
      fetch: () => new Response("ok"),
    });
    try {
      const info = await readTlsCertificate("localhost", server.port);
      expect(info.authorized).toBe(false);
      expect(info.issuer).toBe("Gantry Test CA");
      const days = Math.floor((new Date(info.validTo!).getTime() - Date.now()) / 86_400_000);
      expect(days).toBeGreaterThanOrEqual(9);
      expect(days).toBeLessThanOrEqual(10);
    } finally {
      server.stop(true);
    }
  });

  test("a closed port rejects instead of hanging", async () => {
    await expect(readTlsCertificate("127.0.0.1", 1)).rejects.toThrow();
  });
});
