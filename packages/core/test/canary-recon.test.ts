import { describe, expect, test } from "bun:test";
import type { HttpTrace } from "../src/context/types";
import type { DnsLookup } from "../src/pentest/live/email";
import { reconSubdomains } from "../src/pentest/live/recon";

/** A DNS double: CNAMEs and which names have an address. */
function fakeDns(o: { cname?: Record<string, string[]>; hosts?: string[]; noCname?: boolean } = {}): DnsLookup {
  const base: DnsLookup = {
    resolveTxt: async () => [],
    resolveMx: async () => [],
    hasAddress: async (n) => (o.hosts ?? []).includes(n.toLowerCase()),
  };
  if (o.noCname) return base;
  return { ...base, resolveCname: async (n) => o.cname?.[n.toLowerCase()] ?? [] };
}

/** A GET double keyed by host. */
function fakeGet(pages: Record<string, { status?: number; body?: string }>) {
  const calls: string[] = [];
  const get = async (probeId: string, url: string): Promise<HttpTrace> => {
    calls.push(url);
    const host = new URL(url).hostname;
    const p = pages[host];
    if (!p) return { probeId, request: { method: "GET", url, headers: {} }, error: "ENOTFOUND", latencyMs: 1, curl: `curl ${url}` };
    return {
      probeId,
      request: { method: "GET", url, headers: {} },
      response: { status: p.status ?? 200, headers: {}, bodySnippet: p.body ?? "", setCookies: [] },
      latencyMs: 1,
      curl: `curl ${url}`,
    };
  };
  return { get, calls };
}

const ct = (names: string[]) => async () => names;

describe("CAN-20 subdomain takeover", () => {
  test("flags a dangling Vercel CNAME whose target has no address", async () => {
    const r = await reconSubdomains("example.com", fakeDns({ cname: { "old.example.com": ["cname.vercel-dns.com"] }, hosts: [] }), {
      ctLookup: ct(["old.example.com"]),
      get: fakeGet({ "old.example.com": { status: 404, body: "anything" } }).get,
    });
    const f = r.findings.find((x) => x.ruleId === "CAN-20");
    expect(f?.severity).toBe("CRITICAL");
    expect(f?.title).toContain("old.example.com");
    expect(f?.evidence).toContain("Vercel");
    expect(f?.evidence).toContain("no DNS address");
  });

  test("flags a live CNAME target when the page shows the provider's unclaimed-name response", async () => {
    const r = await reconSubdomains("example.com", fakeDns({ cname: { "blog.example.com": ["user.github.io"] }, hosts: ["user.github.io"] }), {
      ctLookup: ct(["blog.example.com"]),
      get: fakeGet({ "blog.example.com": { status: 404, body: "There isn't a GitHub Pages site here." } }).get,
    });
    const f = r.findings.find((x) => x.ruleId === "CAN-20");
    expect(f?.title).toContain("GitHub Pages");
  });

  test("does not flag a healthy app (live target, normal page)", async () => {
    const r = await reconSubdomains("example.com", fakeDns({ cname: { "app.example.com": ["cname.vercel-dns.com"] }, hosts: ["cname.vercel-dns.com"] }), {
      ctLookup: ct(["app.example.com"]),
      get: fakeGet({ "app.example.com": { status: 200, body: "<html>welcome</html>" } }).get,
    });
    expect(r.findings.some((x) => x.ruleId === "CAN-20")).toBe(false);
  });

  test("ignores a CNAME to a host that isn't a known takeover target", async () => {
    const r = await reconSubdomains("example.com", fakeDns({ cname: { "mail.example.com": ["ghs.googlehosted.com"] } }), {
      ctLookup: ct(["mail.example.com"]),
      get: fakeGet({}).get,
    });
    expect(r.findings.length).toBe(0);
  });
});

describe("CAN-21 forgotten environments", () => {
  test("flags an open staging host that serves a real page", async () => {
    const r = await reconSubdomains("example.com", fakeDns({ hosts: ["staging.example.com"] }), {
      ctLookup: ct(["staging.example.com"]),
      get: fakeGet({ "staging.example.com": { status: 200, body: "x".repeat(400) } }).get,
    });
    const f = r.findings.find((x) => x.ruleId === "CAN-21");
    expect(f?.severity).toBe("HIGH");
    expect(f?.title).toContain("staging.example.com");
  });

  test("does not flag a staging host behind auth (401)", async () => {
    const r = await reconSubdomains("example.com", fakeDns(), {
      ctLookup: ct(["dev.example.com"]),
      get: fakeGet({ "dev.example.com": { status: 401, body: "Unauthorized" } }).get,
    });
    expect(r.findings.some((x) => x.ruleId === "CAN-21")).toBe(false);
  });

  test("leaves ordinary production subdomains alone", async () => {
    const r = await reconSubdomains("example.com", fakeDns(), {
      ctLookup: ct(["api.example.com", "www.example.com"]),
      get: fakeGet({ "api.example.com": { status: 200, body: "x".repeat(400) } }).get,
    });
    expect(r.findings.some((x) => x.ruleId === "CAN-21")).toBe(false);
  });
});

describe("recon enumeration and limits", () => {
  test("strips wildcards and the apex/www, dedupes, and keeps only names under the org", async () => {
    const r = await reconSubdomains("example.com", fakeDns(), {
      ctLookup: ct(["*.example.com", "example.com", "www.example.com", "a.example.com", "a.example.com", "evil.com", "b.other.net"]),
      get: fakeGet({}).get,
    });
    expect(r.subdomains).toEqual(["a.example.com"]);
  });

  test("a crt.sh failure is a notice, not a throw", async () => {
    const r = await reconSubdomains("example.com", fakeDns(), {
      ctLookup: async () => {
        throw new Error("rate limited");
      },
    });
    expect(r.findings).toEqual([]);
    expect(r.notices.join(" ")).toContain("rate limited");
  });

  test("respects the request budget", async () => {
    const names = Array.from({ length: 10 }, (_, i) => `dev-${i}.example.com`);
    const pages = Object.fromEntries(names.map((h) => [h, { status: 200, body: "x".repeat(400) }]));
    const { get, calls } = fakeGet(pages);
    const r = await reconSubdomains("example.com", fakeDns(), { ctLookup: ct(names), get, maxRequests: 4 });
    // 1 (crt) counted internally; GETs capped so far fewer than 10 hosts are probed.
    expect(calls.length).toBeLessThanOrEqual(4);
    expect(r.notices.join(" ")).toContain("budget");
  });

  test("without a CNAME resolver, CAN-20 is noted as limited but CAN-21 still runs", async () => {
    const r = await reconSubdomains("example.com", fakeDns({ noCname: true }), {
      ctLookup: ct(["preview.example.com"]),
      get: fakeGet({ "preview.example.com": { status: 200, body: "x".repeat(400) } }).get,
    });
    expect(r.notices.join(" ")).toContain("CNAME");
    expect(r.findings.some((x) => x.ruleId === "CAN-21")).toBe(true);
  });
});
