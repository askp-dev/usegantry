import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { HttpTrace } from "../src/context/types";
import { runCanary } from "../src/pentest/canary";
import {
  auditThirdPartyScripts,
  type BaasConfig,
  detectVersions,
  findBaasConfig,
  fingerprintVersions,
  probeBaasExposure,
  probeMcpEndpoints,
  probeSurfaces,
} from "../src/pentest/live/exposure";

/** A fake budgeted GET: look the url up in `routes`, 404 otherwise. */
function fakeGet(routes: Record<string, { status?: number; body?: string; headers?: Record<string, string> }>) {
  const seen: string[] = [];
  const get = async (url: string): Promise<HttpTrace | null> => {
    seen.push(url);
    const r = routes[url];
    const status = r?.status ?? (r ? 200 : 404);
    return {
      probeId: "test",
      request: { method: "GET", url, headers: {} },
      response: { status, headers: { "content-type": "application/json", ...r?.headers }, bodySnippet: r?.body ?? "" },
      latencyMs: 1,
      curl: "",
    };
  };
  return { get, seen };
}

/** A base64url anon-role Supabase JWT (signature is arbitrary; only the payload is read). */
function anonJwt(role = "anon"): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ role, ref: "abcdefghij1234567890", iat: 1 })}.c2lnbmF0dXJlX3h4eA`;
}

describe("CAN-16: public BaaS key reads private data", () => {
  const SUPA = "https://abcdefghij1234567890.supabase.co";
  const KEY = anonJwt();

  test("finds the Supabase url + anon key in the shipped JS", () => {
    const cfg = findBaasConfig([`<script src="/a.js">`, `const c=createClient("${SUPA}","${KEY}")`]);
    expect(cfg.supabase).toEqual({ url: SUPA, anonKey: KEY });
    expect(findBaasConfig(["nothing here"]).supabase).toBeUndefined();
    // A service-role key shape is still a JWT but we only wire up what the browser legitimately ships (anon).
    expect(findBaasConfig([`url="${SUPA}"`]).supabase).toBeUndefined();
  });

  test("CRITICAL when a table returns rows to the anon key; evidence has columns, never values", async () => {
    const key = `?apikey=${encodeURIComponent(KEY)}`;
    const { get } = fakeGet({
      [`${SUPA}/rest/v1/${key}`]: { body: JSON.stringify({ definitions: { profiles: {}, rpc_x: {} } }) },
      [`${SUPA}/rest/v1/profiles?select=*&limit=1&apikey=${encodeURIComponent(KEY)}`]: {
        body: JSON.stringify([{ id: 1, email: "real@user.com", secret_token: "tok_live_xxx" }]),
      },
    });
    const findings = await probeBaasExposure({ supabase: { url: SUPA, anonKey: KEY } } as BaasConfig, get);
    expect(findings).toHaveLength(1);
    expect(findings[0].ruleId).toBe("CAN-16");
    expect(findings[0].severity).toBe("CRITICAL");
    expect(findings[0].evidence).toContain("profiles");
    expect(findings[0].evidence).toContain("email");
    // Values must never appear.
    expect(JSON.stringify(findings)).not.toContain("real@user.com");
    expect(JSON.stringify(findings)).not.toContain("tok_live_xxx");
  });

  test("no finding when RLS blocks the read (401 or empty array)", async () => {
    const key = `?apikey=${encodeURIComponent(KEY)}`;
    const { get } = fakeGet({
      [`${SUPA}/rest/v1/${key}`]: { body: JSON.stringify({ definitions: { profiles: {} } }) },
      [`${SUPA}/rest/v1/profiles?select=*&limit=1&apikey=${encodeURIComponent(KEY)}`]: { body: "[]" },
    });
    expect(await probeBaasExposure({ supabase: { url: SUPA, anonKey: KEY } } as BaasConfig, get)).toEqual([]);
  });

  test("Firebase RTDB that answers /.json is CRITICAL; a storage listing is HIGH", async () => {
    const db = "https://demo-default-rtdb.firebaseio.com";
    const { get } = fakeGet({
      [`${db}/.json?shallow=true`]: { body: JSON.stringify({ users: true, orders: true }) },
      "https://firebasestorage.googleapis.com/v0/b/demo.appspot.com/o": { body: JSON.stringify({ items: [{ name: "a" }, { name: "b" }] }) },
    });
    const findings = await probeBaasExposure({ firebase: { databaseURL: db, storageBucket: "demo.appspot.com", projectId: "demo" } }, get);
    expect(findings.map((f) => f.severity).sort()).toEqual(["CRITICAL", "HIGH"]);
    expect(findings[0].evidence).toContain("users");
  });
});

describe("CAN-17: known-exploited framework version (fingerprint only)", () => {
  test("reads Next/React from a bundle and WordPress from the generator tag", () => {
    const v = detectVersions(`<meta name="generator" content="WordPress 6.5.2">`, {}, [`self.__NEXT_VERSION="15.5.2";"react":"19.1.0"`]);
    expect(v.get("wordpress")).toBe("6.5.2");
    expect(v.get("next")).toBe("15.5.2");
    expect(v.get("react")).toBe("19.1.0");
  });

  test("flags a Next.js version inside a React2Shell window, not a patched one", () => {
    const vuln = fingerprintVersions("", {}, [`self.__NEXT_VERSION="15.5.2"`]);
    expect(vuln).toHaveLength(1);
    expect(vuln[0].ruleId).toBe("CAN-17");
    expect(vuln[0].severity).toBe("CRITICAL");
    expect(vuln[0].evidence).toMatch(/React2Shell|CVE-2025-66478/);
    expect(vuln[0].agentRemediationPrompt).toContain("did not attempt the exploit");
    // 15.5.18 clears React2Shell and the May-2026 middleware batch (15.5.7 still trips CVE-2026-44575).
    expect(fingerprintVersions("", {}, [`self.__NEXT_VERSION="15.5.18"`])).toEqual([]);
    expect(fingerprintVersions("", {}, [`self.__NEXT_VERSION="15.5.7"`])[0]?.evidence).toMatch(/CVE-2026-44575/);
    // A branch with no listed window (14.x) isn't flagged.
    expect(fingerprintVersions("", {}, [`self.__NEXT_VERSION="14.2.0"`])).toEqual([]);
  });
});

describe("CAN-18: exposed MCP endpoint (GET only)", () => {
  test("flags an SSE or JSON-RPC endpoint, ignores a 404 or a 401", async () => {
    const o = "https://app.example";
    const { get, seen } = fakeGet({
      [`${o}/sse`]: { headers: { "content-type": "text/event-stream" }, body: "" },
      [`${o}/mcp`]: { body: `{"jsonrpc":"2.0","error":{"code":-32600,"message":"Only POST"}}` },
      [`${o}/api/mcp`]: { status: 401, body: "unauthorized" },
    });
    const findings = await probeMcpEndpoints(o, get);
    expect(findings).toHaveLength(1);
    expect(findings[0].ruleId).toBe("CAN-18");
    expect(findings[0].evidence).toContain("/sse");
    expect(findings[0].evidence).toContain("/mcp");
    expect(findings[0].evidence).not.toContain("/api/mcp"); // 401 = protected
    expect(findings[0].evidence).toContain("did not");
    expect(seen.every((u) => u.startsWith(o))).toBe(true);
  });

  test("a plain 404 everywhere gives nothing", async () => {
    expect(await probeMcpEndpoints("https://app.example", fakeGet({}).get)).toEqual([]);
  });
});

describe("CAN-24: exposed admin / docs / dev surfaces (content-signature gated)", () => {
  test("flags an OpenAPI spec and Swagger UI, ignores a generic 200 HTML page", async () => {
    const o = "https://app.example";
    const { get } = fakeGet({
      [`${o}/openapi.json`]: { body: `{"openapi":"3.0.0","paths":{}}` },
      [`${o}/api-docs`]: { headers: { "content-type": "text/html" }, body: `<div id="swagger-ui"></div><script>SwaggerUIBundle({})</script>` },
      [`${o}/graphql`]: { headers: { "content-type": "text/html" }, body: `<!doctype html><html><body>home</body></html>` }, // not an IDE
    });
    const findings = await probeSurfaces(o, get);
    expect(findings).toHaveLength(1);
    expect(findings[0].ruleId).toBe("CAN-24");
    expect(findings[0].evidence).toContain("/openapi.json");
    expect(findings[0].evidence).toContain("/api-docs");
    expect(findings[0].evidence).not.toContain("/graphql");
  });
});

describe("CAN-19: compromised or unpinned third-party scripts (passive)", () => {
  const page = new URL("https://app.example/");
  test("flags a compromised CDN as HIGH and an unpinned CDN as MEDIUM", () => {
    const html = `
      <script src="https://cdn.polyfill.io/v3/polyfill.min.js"></script>
      <script src="https://cdn.jsdelivr.net/npm/chart.js"></script>
      <script src="https://js.stripe.com/v3/"></script>
      <script src="/app.js"></script>
      <script src="https://unpkg.com/thing@1.2.3/x.js" integrity="sha384-abc"></script>`;
    const findings = auditThirdPartyScripts(html, page);
    const byId = Object.fromEntries(findings.map((f) => [f.title, f]));
    const compromised = findings.find((f) => f.title.includes("compromised"));
    const unpinned = findings.find((f) => f.title.includes("without integrity"));
    expect(compromised?.severity).toBe("HIGH");
    expect(compromised?.evidence).toContain("polyfill.io");
    expect(unpinned?.severity).toBe("MEDIUM");
    expect(unpinned?.evidence).toContain("jsdelivr");
    // Stripe (known SDK), the first-party script, and the SRI-pinned unpkg script are all fine.
    expect(JSON.stringify(findings)).not.toContain("js.stripe.com");
    expect(JSON.stringify(findings)).not.toContain("/app.js");
    expect(unpinned?.evidence).not.toContain("unpkg.com/thing@1.2.3");
    expect(byId).toBeDefined();
  });

  test("a page with only first-party and pinned scripts is clean", () => {
    expect(auditThirdPartyScripts(`<script src="/a.js"></script><script src="https://js.stripe.com/v3/"></script>`, page)).toEqual([]);
  });
});

describe("batch-1 integration: runCanary --probe against a local server", () => {
  let server: ReturnType<typeof Bun.serve>;
  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req) {
        const u = new URL(req.url);
        switch (u.pathname) {
          case "/":
            return new Response(`<!doctype html><html><body><meta name="generator" content="WordPress 5.0.0">home</body></html>`, {
              headers: { "content-type": "text/html" },
            });
          case "/sse":
            return new Response("event: message\n", { headers: { "content-type": "text/event-stream" } });
          case "/openapi.json":
            return new Response(`{"openapi":"3.0.1","paths":{}}`, { headers: { "content-type": "application/json" } });
        }
        return new Response("not found", { status: 404 });
      },
    });
  });
  afterAll(() => server.stop(true));

  test("finds the exposed MCP endpoint (CAN-18), the OpenAPI surface (CAN-24) and the outdated WordPress (CAN-17)", async () => {
    const r = await runCanary(`http://127.0.0.1:${server.port}/`, { probe: true, probeDelayMs: 0 });
    const ids = new Set(r.findings.map((f) => f.ruleId));
    expect(ids.has("CAN-18")).toBe(true);
    expect(ids.has("CAN-24")).toBe(true);
    expect(ids.has("CAN-17")).toBe(true);
    expect(r.findings.find((f) => f.ruleId === "CAN-17")?.evidence).toContain("wordpress 5.0.0");
  });
});
