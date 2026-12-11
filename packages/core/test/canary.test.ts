import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type CanaryOptions,
  frameAncestors,
  main,
  readTlsCertificate,
  runCanary as realRunCanary,
  renderCanaryText,
  type TlsInfo,
} from "../src/pentest/canary";
import { checkEmailAuth, type DnsLookup, orgDomain } from "../src/pentest/live/email";
import { parseCsp, sessionCookieProblems, weakScriptPolicy } from "../src/pentest/live/headers";

const NOW = new Date("2026-12-01T12:00:00Z");

const nxdomain = () => Object.assign(new Error("queryTxt ENOTFOUND"), { code: "ENOTFOUND" });
/** Fake public DNS. Defaults: a domain that sends no mail and says so, and no www/apex twin. */
function fakeDns(o: { txt?: Record<string, string[]>; mx?: Record<string, string[]>; hosts?: string[]; fail?: boolean } = {}): DnsLookup {
  const txt = o.txt ?? { "app.example": ["v=spf1 -all"], "_dmarc.app.example": ["v=DMARC1; p=reject"] };
  return {
    async resolveTxt(name) {
      if (o.fail) throw Object.assign(new Error("queryTxt ETIMEOUT"), { code: "ETIMEOUT" });
      if (!txt[name]) throw nxdomain();
      return txt[name].map((t) => [t]);
    },
    async resolveMx(name) {
      return (o.mx?.[name] ?? []).map((exchange) => ({ exchange, priority: 10 }));
    },
    async hasAddress(name) {
      return (o.hosts ?? []).includes(name);
    },
  };
}
/** Every test runs against fake DNS unless it passes its own. */
const runCanary = (url: string, opts: CanaryOptions = {}) => realRunCanary(url, { dns: fakeDns(), ...opts });
const inDays = (d: number) => new Date(NOW.getTime() + d * 86_400_000).toUTCString();
const tlsOk =
  (days = 80): (() => Promise<TlsInfo>) =>
  async () => ({ authorized: true, validTo: inDays(days), issuer: "Let's Encrypt", subject: "app.example" });
const GOOD = {
  "strict-transport-security": "max-age=63072000; includeSubDomains",
  "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "cache-control": "private, no-store",
};

/** Answer by URL from a table; anything unlisted is a connection error (port closed). */
function mockFetch(routes: Record<string, { status?: number; headers?: Record<string, string>; cookies?: string[]; cors?: Record<string, string> }>) {
  const seen: Array<{ url: string; init?: RequestInit }> = [];
  const spy = spyOn(globalThis, "fetch").mockImplementation((async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, init });
    const r = routes[url];
    if (!r) throw new TypeError(`connect ECONNREFUSED ${url}`);
    const headers = new Headers(r.headers ?? {});
    for (const c of r.cookies ?? []) headers.append("set-cookie", c);
    const origin = new Headers(init?.headers).get("origin");
    if (origin) for (const [k, v] of Object.entries(r.cors ?? {})) headers.set(k, v.replace("$ORIGIN", origin));
    return new Response("<html></html>", { status: r.status ?? 200, headers });
  }) as typeof fetch);
  return { seen, spy };
}
afterEach(() => (globalThis.fetch as unknown as { mockRestore?: () => void }).mockRestore?.());

const ids = (r: Awaited<ReturnType<typeof runCanary>>) => r.findings.map((f) => `${f.ruleId}:${f.severity}`).sort();

describe("runCanary on a production-style https site", () => {
  test("clean site: no findings, only GETs with no credentials (one carries a foreign Origin)", async () => {
    const { seen } = mockFetch({
      "https://app.example/": { headers: GOOD },
      "http://app.example/": { status: 301, headers: { location: "https://app.example/" } },
    });
    const r = await runCanary("https://app.example", { now: NOW, readTls: tlsOk() });
    expect(r.findings).toEqual([]);
    expect(r.tls?.daysLeft).toBe(80);
    expect(r.headers["strict-transport-security"]).toBe(GOOD["strict-transport-security"]);
    const withHeaders = seen.filter((s) => Object.keys((s.init?.headers as Record<string, string>) ?? {}).length);
    expect(withHeaders.map((s) => s.init?.headers)).toEqual([{ origin: "https://evil.gantry.test" }]);
    for (const s of seen) {
      expect(s.init?.method ?? "GET").toBe("GET");
      expect(s.init?.body).toBeUndefined();
    }
    // CAN-22 (legacy TLS) needs a real handshake; with TLS mocked and no legacy seam it's not checked.
    expect(r.skipped).toEqual(["CAN-22"]);
    // This site has no www twin in DNS (CAN-08).
    expect(r.notApplicable.sort()).toEqual(["CAN-08"]);
    // Passive, unauthenticated: the public page's CORS looked safe and no signed-in response or login cookie was
    // seen, so CAN-06/CAN-07/CAN-23 can't be confirmed for signed-in routes — unverified, not a clean pass.
    expect(r.unverified.sort()).toEqual(["CAN-06", "CAN-07", "CAN-23"]);
    expect(renderCanaryText(r)).toContain("CAN-08 not applicable");
    expect(renderCanaryText(r)).toContain("? CAN-06 unverified");
    expect(renderCanaryText(r)).toContain("? CAN-07 unverified");
    expect(renderCanaryText(r)).not.toContain("✓ CAN-07");
    expect(renderCanaryText(r)).not.toContain("✓ CAN-06");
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
    expect(closed.skipped).toEqual(["CAN-22"]);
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
    expect(expired.skipped).toEqual(["CAN-02", "CAN-03", "CAN-04", "CAN-05", "CAN-06", "CAN-07", "CAN-08", "CAN-09", "CAN-10", "CAN-22", "CAN-23"]);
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

const REDIRECT = { status: 301, headers: { location: "https://app.example/" } };

describe("canary web checks beyond headers (CAN-06..CAN-10)", () => {
  test("CAN-06: an echoed Origin with credentials is HIGH; an echo without credentials is fine", async () => {
    mockFetch({
      "https://app.example/": { headers: GOOD, cors: { "access-control-allow-origin": "$ORIGIN", "access-control-allow-credentials": "true" } },
      "http://app.example/": REDIRECT,
    });
    const r = await runCanary("https://app.example", { now: NOW, readTls: tlsOk() });
    expect(ids(r)).toEqual(["CAN-06:HIGH"]);
    expect(r.findings[0].evidence).toContain("evil.gantry.test");

    mockFetch({ "https://app.example/": { headers: GOOD, cors: { "access-control-allow-origin": "$ORIGIN" } }, "http://app.example/": REDIRECT });
    expect(ids(await runCanary("https://app.example", { now: NOW, readTls: tlsOk() }))).toEqual([]);
  });

  test("CAN-07: login cookies need Secure + HttpOnly (HIGH) and SameSite (MEDIUM); analytics and CSRF cookies are ignored", async () => {
    const route = (cookies: string[]) => mockFetch({ "https://app.example/": { headers: GOOD, cookies }, "http://app.example/": REDIRECT });
    route(["session=abc; Path=/", "_ga=GA1.2; Path=/", "csrf_token=x; Path=/"]);
    const r = await runCanary("https://app.example", { now: NOW, readTls: tlsOk() });
    expect(ids(r)).toEqual(["CAN-07:HIGH"]);
    expect(r.findings[0].evidence).toContain("session (missing Secure, HttpOnly, SameSite)");
    expect(r.findings[0].evidence).not.toContain("_ga");

    route(["__Secure-next-auth.session-token=abc; Path=/; Secure; HttpOnly"]);
    expect(ids(await runCanary("https://app.example", { now: NOW, readTls: tlsOk() }))).toEqual(["CAN-07:MEDIUM"]);

    route(["session=abc; Path=/; Secure; HttpOnly; SameSite=Lax", "auth=; Max-Age=0"]);
    expect(ids(await runCanary("https://app.example", { now: NOW, readTls: tlsOk() }))).toEqual([]);

    // Cookies set on a redirect hop count too.
    mockFetch({
      "https://app.example/": {
        status: 302,
        headers: { location: "https://app.example/home", "cache-control": "private, no-store" },
        cookies: ["sid=1; Path=/; HttpOnly; SameSite=Lax"],
      },
      "https://app.example/home": { headers: GOOD },
      "http://app.example/": REDIRECT,
    });
    const hop = await runCanary("https://app.example", { now: NOW, readTls: tlsOk() });
    expect(ids(hop)).toEqual(["CAN-07:HIGH"]);
    expect(hop.findings[0].title).toContain("Secure");
  });

  test("CAN-22: a successful legacy handshake is a finding; a client that can't offer legacy is a skip, never a pass", async () => {
    mockFetch({ "https://app.example/": { headers: GOOD }, "http://app.example/": REDIRECT });
    const run = (legacy: Awaited<ReturnType<NonNullable<Parameters<typeof runCanary>[1]>["readLegacyTls"] & {}>>) =>
      runCanary("https://app.example", { now: NOW, readTls: tlsOk(), readLegacyTls: async () => legacy });

    const accepted = await run({ accepted: true, version: "TLSv1.1" });
    expect(ids(accepted)).toEqual(["CAN-22:MEDIUM"]);
    expect(accepted.findings[0].evidence).toContain("TLSv1.1");

    // Server refused legacy (we could offer it): CAN-22 passes — no finding, not skipped.
    const refused = await run({ accepted: false, canOffer: true, reason: "tlsv1 alert protocol version" });
    expect(refused.findings).toEqual([]);
    expect(refused.skipped).not.toContain("CAN-22");

    // This machine can't offer legacy TLS: we can't conclude anything, so skip (never pass).
    const cant = await run({ accepted: false, canOffer: false, reason: "unsupported protocol" });
    expect(cant.findings).toEqual([]);
    expect(cant.skipped).toContain("CAN-22");
  });

  test("CAN-23: a signed-in response that shared caches can store is flagged; private/no-store is fine", async () => {
    const run = () =>
      runCanary("https://app.example", { now: NOW, readTls: tlsOk(), readLegacyTls: async () => ({ accepted: false, canOffer: true, reason: "refused" }) });
    const cookie = "session=abc; Path=/; Secure; HttpOnly; SameSite=Lax";
    // GOOD without its no-store default, so we control Cache-Control per case.
    const base = {
      "strict-transport-security": GOOD["strict-transport-security"],
      "content-security-policy": GOOD["content-security-policy"],
      "x-content-type-options": "nosniff",
    } as Record<string, string>;
    const mock = (cacheControl?: string) =>
      mockFetch({
        "https://app.example/": { headers: cacheControl ? { ...base, "cache-control": cacheControl } : base, cookies: [cookie] },
        "http://app.example/": REDIRECT,
      });

    mock("public, max-age=600");
    expect(ids(await run()).filter((i) => i.startsWith("CAN-23"))).toEqual(["CAN-23:MEDIUM"]);

    // Missing Cache-Control on a page that sets a session cookie is also cacheable by a shared cache.
    mock();
    expect(ids(await run()).filter((i) => i.startsWith("CAN-23"))).toEqual(["CAN-23:MEDIUM"]);

    mock("private, no-store");
    expect(ids(await run()).filter((i) => i.startsWith("CAN-23"))).toEqual([]);
  });

  test("cookie and CSP readers", () => {
    expect(sessionCookieProblems(["sb-abc-auth-token=x; Secure; SameSite=Lax"], true)).toEqual([]); // Supabase reads it from JS by design
    expect(sessionCookieProblems(["token=x; HttpOnly; SameSite=None"], true)[0].missing).toEqual(["Secure", "SameSite other than None"]);
    expect(sessionCookieProblems(["session=x; HttpOnly; SameSite=Strict"], false)).toEqual([]); // Secure only matters on https
    expect(parseCsp("default-src 'self'; script-src 'self', img-src *")).toHaveLength(2);
    expect(weakScriptPolicy("default-src 'self'")).toEqual([]);
    expect(weakScriptPolicy("script-src 'self' 'unsafe-inline'")[0]).toContain("unsafe-inline");
    expect(weakScriptPolicy("script-src 'nonce-r4nd' 'unsafe-inline' 'strict-dynamic' https:")).toEqual([]);
    expect(weakScriptPolicy("script-src * ")[0]).toContain("any site");
    expect(weakScriptPolicy("img-src 'self'")[0]).toContain("aren't restricted");
    // A script must pass every policy, so one strong policy is enough.
    expect(weakScriptPolicy("script-src 'unsafe-inline', script-src 'self'")).toEqual([]);
    expect(weakScriptPolicy(null)).toEqual([]);
  });

  test("CAN-09: an enforced CSP that allows inline scripts is MEDIUM", async () => {
    mockFetch({
      "https://app.example/": {
        headers: { ...GOOD, "content-security-policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'" },
      },
      "http://app.example/": REDIRECT,
    });
    const r = await runCanary("https://app.example", { now: NOW, readTls: tlsOk() });
    expect(ids(r)).toEqual(["CAN-09:MEDIUM"]);
    expect(r.findings[0].agentRemediationPrompt).toContain("nonce");
  });

  test("CAN-08: the www twin needs a valid certificate and an https redirect; no twin in DNS is fine", async () => {
    const routes = { "https://app.example/": { headers: GOOD }, "http://app.example/": REDIRECT, "http://www.app.example/": { status: 200 } };
    mockFetch(routes);
    const byHost =
      (bad: string) =>
      async (host: string): Promise<TlsInfo> =>
        host === bad ? { authorized: false, authorizationError: "ERR_TLS_CERT_ALTNAME_INVALID", validTo: inDays(60) } : tlsOk()();
    const dns = fakeDns({ hosts: ["www.app.example"] });
    const r = await runCanary("https://app.example", { now: NOW, readTls: byHost("www.app.example"), dns });
    expect(ids(r)).toEqual(["CAN-08:HIGH"]);
    expect(r.findings[0].evidence).toContain("fails verification");
    expect(r.findings[0].evidence).toContain("answers 200");
    expect(r.tls?.authorized).toBe(true); // the report's certificate is still the main site's

    mockFetch({ ...routes, "http://www.app.example/": { status: 301, headers: { location: "https://app.example/" } } });
    expect(ids(await runCanary("https://app.example", { now: NOW, readTls: tlsOk(), dns }))).toEqual([]);
    expect(ids(await runCanary("https://app.example", { now: NOW, readTls: byHost("www.app.example") }))).toEqual([]); // no www record

    // A twin already reached through the redirect chain isn't checked twice, and subdomains have no twin.
    mockFetch({
      "https://app.example/": { status: 301, headers: { location: "https://www.app.example/" } },
      "https://www.app.example/": { headers: GOOD },
      "http://app.example/": REDIRECT,
    });
    expect(ids(await runCanary("https://app.example", { now: NOW, readTls: tlsOk(), dns }))).toEqual([]);
  });

  test("CAN-10: SPF and DMARC, for domains that send mail and for ones that don't", async () => {
    expect(orgDomain("www.shop.co.uk")).toBe("shop.co.uk");
    expect(orgDomain("app.example.com")).toBe("example.com");
    expect(orgDomain("tenant.vercel.app")).toBeNull();
    expect(orgDomain("10.0.0.1")).toBeNull();

    const mail = fakeDns({
      txt: { "app.example": ["v=spf1 include:_spf.resend.com ~all", "google-site-verification=x"], "_dmarc.app.example": ["v=DMARC1; p=none"] },
      mx: { "app.example": ["mx.resend.com"] },
    });
    expect((await checkEmailAuth("app.example", mail))?.problems.map((p) => p.severity)).toEqual(["MEDIUM"]);

    mockFetch({ "https://app.example/": { headers: GOOD }, "http://app.example/": REDIRECT });
    const noDmarc = fakeDns({ txt: { "app.example": ["v=spf1 include:sendgrid.net +all"] }, mx: { "app.example": ["mx.example"] } });
    const r = await runCanary("https://app.example", { now: NOW, readTls: tlsOk(), dns: noDmarc });
    expect(ids(r)).toEqual(["CAN-10:HIGH"]);
    expect(r.findings[0].file).toBe("dns:app.example");
    expect(r.findings[0].evidence).toContain("+all");
    expect(r.findings[0].evidence).toContain("no DMARC");

    const silent = fakeDns({ txt: { "app.example": ["some-verification=1"] } });
    const s = await runCanary("https://app.example", { now: NOW, readTls: tlsOk(), dns: silent });
    expect(ids(s)).toEqual(["CAN-10:MEDIUM"]);
    expect(s.findings[0].agentRemediationPrompt).toContain("v=spf1 -all");

    // DNS that times out is a skip, never a pass. No records at all is a domain anyone can spoof.
    const down = await runCanary("https://app.example", { now: NOW, readTls: tlsOk(), dns: fakeDns({ fail: true }) });
    expect(down.findings).toEqual([]);
    expect(down.skipped).toEqual(["CAN-22", "CAN-10"]);
    expect(renderCanaryText(down)).toContain("CAN-10 not checked");
    const bare = await runCanary("https://app.example", { now: NOW, readTls: tlsOk(), dns: fakeDns({ txt: {} }) });
    expect(ids(bare)).toEqual(["CAN-10:MEDIUM"]);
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
    expect(r.skipped.sort()).toEqual(["CAN-01", "CAN-02", "CAN-03", "CAN-08", "CAN-10", "CAN-22"]);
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
