# `gantry check --json` and `gantry roast --json`

Gantry owns these contracts. The site (`site/`, usegantry.app) renders them. The schemas are in
[`packages/core/schema/check.schema.json`](../packages/core/schema/check.schema.json) and
[`packages/core/schema/roast.schema.json`](../packages/core/schema/roast.schema.json), and a test validates
real output against both. `schemaVersion` is `1`. Additive changes keep `1`; anything else bumps it.

Both commands accept `https://github.com/<owner>/<repo>[/tree/<ref>]` or a local path. They run the static rules
offline: nothing is executed, installed or probed. `--online` additionally allows the name-only lookups
(DEP-01/DEP-02 advisories via OSV.dev, CISA KEV, deps.dev and PyPI; LEG-01 registry checks). Only package names and
versions are sent, never code, and private-looking names are withheld.

## `check`: for the repo owner

```jsonc
{
  "schemaVersion": 1,
  "mode": "check",
  "repo": { "owner": "acme", "name": "app", "ref": "main", "sha": "3f2c…" }, // owner "" and ref null for local paths
  "score": 42,                                  // 0–100
  "status": "LAUNCH_BLOCKED",                   // LAUNCH_READY | NEEDS_REVIEW | LAUNCH_BLOCKED
  "headline": "Not ready to launch yet: fix 3 issues marked \"Fix before launch\" first.",
  "summary": { "critical": 3, "high": 5, "medium": 2 },
  "topFixes": [                                 // ≤ 5, one per rule, "before-launch" first
    {
      "ruleId": "SEC-01",
      "severity": "CRITICAL",
      "category": "before-launch",              // before-launch | soon | nice-to-have
      "title": "Missing or Permissive Row-Level Security (RLS)",
      "plainWhy": "Anyone with your public anon key can read every row…",
      "file": "supabase/migrations/0001_init.sql",
      "line": 12,
      "agentPrompt": "In supabase/migrations/0001_init.sql:12, enable RLS…"   // paste into Cursor / Claude Code
    }
  ],
  "categories": [
    { "id": "before-launch", "label": "Fix before launch", "count": 3 },
    { "id": "soon", "label": "Fix soon", "count": 5 },
    { "id": "nice-to-have", "label": "Nice to have", "count": 2 }
  ],
  "notices": ["Static analysis only: no code was run and nothing was probed. A clean result isn't a security guarantee."],
  "advisoriesAsOf": "2026-10-22T06:17:03.000Z", // optional: when DEP-01's advisory data was fetched
  "generatedAt": "2026-10-21T12:00:00.000Z"
}
```

- No evidence snippets. `title`, `plainWhy` and `agentPrompt` pass through a secret scrubber, so nothing shaped like a live key survives.
- Group by `category` and show the `label` text exactly. Lead with the `headline`; don't put rule IDs in headlines.
- `--md` renders the same data as a PR-comment table.
- `advisoriesAsOf` is present only when DEP-01 actually ran: with `--online`, or on a local path that has a
  `.gantry/advisories/` cache. Without it, `notices` carries "Dependency advisories not checked: …". Show
  "advisories as of <date>" next to the score, and never present a missing date as "no known vulnerabilities".
  Certificates carry the same field (signed), and the verify page shows "Advisories: as of <date>" or "not checked".

## Daily re-check: `scan --only DEP-01,DEP-02`

`gantry init --ci` also writes `.github/workflows/gantry-advisories.yml`: a daily cron job (plus manual dispatch)
that runs `gantry scan . --only DEP-01,DEP-02 --json`, caches `.gantry/advisories/` between runs, and opens or
updates **one** issue labelled `gantry-advisories` (closing it once clean, unless the check was skipped). It needs
only `contents: read` + `issues: write` and never commits. The report JSON it reads is the regular `scan --json`
`AuditReport`; the fields it relies on are `findings[]`, `notices[]` (`kind: "info"` = a count, otherwise a skip)
and `advisoriesAsOf`.

## Daily live-site check: `canary`

`gantry canary <url> --json` checks a deployed site for drift and prints:

```jsonc
{
  "tool": "gantry-canary",
  "version": "0.1.4",
  "url": "https://app.com/",
  "finalUrl": "https://www.app.com/",          // after same-site redirects (apex ↔ www, subdomains)
  "checkedAt": "2026-12-01T06:41:00.000Z",
  "mode": "passive",                            // "probe" with --probe
  "probe": { "ownership": "https://app.com/.well-known/gantry-verify.txt", "requests": 38, "maxRequests": 120 },  // --probe only
  "status": 200,
  "tls": { "authorized": true, "validTo": "Feb 27 06:12:01 2027 GMT", "daysLeft": 87, "issuer": "Let's Encrypt", "subject": "app.com" },
  "headers": { "strict-transport-security": "max-age=63072000", "content-security-policy": null, "...": "..." },
  "findings": [ /* Finding, ruleId CAN-01..CAN-10 + CAN-17/CAN-19 passive, file = the URL checked (CAN-10: "dns:<domain>") */ ],
  "skipped": [ "CAN-02" ],                      // checks that couldn't run (why is in notices): neither passed nor failed
  "notApplicable": [ "CAN-07" ],                // nothing to check on this site (no login cookie, no CSP, no www twin): not a failure
  "unverified": [ "CAN-06", "CAN-23" ],         // observed unauthenticated, so a signed-in route may differ: not a clean pass, not a failure (reason in notices)
  "notices": [ "..." ],                         // checks that couldn't run, error pages, off-site redirects
  "error": "..."                                // only when the site didn't answer at all; nothing else was checked
}
```

Rules: `CAN-01` certificate expired or untrusted (CRITICAL), expiring within 7 days (HIGH) or within `--min-days`
(default 21, MEDIUM); `CAN-02` site on plain http (CRITICAL) or http:// not redirecting to https:// (HIGH); `CAN-03`
HSTS missing or `max-age=0` (HIGH) or under 180 days (MEDIUM); `CAN-04` no enforcing CSP (MEDIUM); `CAN-05` no
frame protection or `nosniff` (MEDIUM); a CSP `frame-ancestors` directive decides framing when present (`*` or a bare
scheme like `https:` counts as none), and `X-Frame-Options` only counts without one. `CAN-06` the page echoes a foreign
`Origin` (`https://evil.gantry.test`) with `Access-Control-Allow-Credentials: true` (HIGH); `CAN-07` a login-looking
cookie set on the page or a redirect hop lacks `Secure` or `HttpOnly` (HIGH) or `SameSite` (MEDIUM; analytics and CSRF
cookies are ignored, and Supabase's JS-read `sb-*-auth-token` isn't asked for HttpOnly); `CAN-08` the www/apex twin of an
apex or www URL resolves but has a bad certificate or serves plain http (HIGH; expiring within `--min-days` is MEDIUM);
`CAN-09` the enforced CSP still lets injected scripts run (`'unsafe-inline'` without a nonce/hash/`'strict-dynamic'`, or
`*`/`https:`/`data:` script sources; MEDIUM); `CAN-10` SPF/DMARC on the registrable domain: a domain with MX or SPF
needs one SPF record without `+all` and a DMARC record (HIGH), `p=none` or `?all` is MEDIUM, and a domain that sends no
mail should publish `v=spf1 -all` and DMARC `p=reject` (MEDIUM). Platform subdomains (`*.vercel.app`, `*.github.io`, …)
are not applicable for CAN-08/10. Two more run passively on the page already fetched: `CAN-17` the framework version
the site ships (Next.js/React from the bundle in probe mode, the `generator` meta tag or `x-powered-by`/`x-generator`
headers otherwise) falls in a known-exploited range from `data/exploited-versions.json` — React2Shell (CVE-2025-66478 /
CVE-2025-55182, CRITICAL, exploited) and the May-2026 Next.js middleware bypasses (CVE-2026-44574/44575, HIGH) are the
current entries; it fingerprints the version only, never the exploit. `CAN-19` a `<script src>` loads from a compromised
CDN (the polyfill.io/bootcss family in `data/risky-scripts.json`, HIGH) or a cross-origin CDN with no Subresource
Integrity (`@latest`/unversioned, MEDIUM); known first-party SDK hosts (Stripe, GTM, Sentry, …) are allowed. If a broken certificate stops
the page loading, the report has the `CAN-01` finding with CAN-02..05 in `skipped` rather than an `error`. Exit 0 when
clean or MEDIUM only, 1 on CRITICAL/HIGH, 2 on a bad URL or an unreachable site. It sends only GETs with no cookies, tokens or body (one of them carries the foreign `Origin` header), TLS handshakes to
the site and its twin, and TXT/MX/A lookups in public DNS.

**`--probe` (active, read-only).** Adds `CAN-11` publicly served `.env*`, `.git`, `.npmrc`, SQL dumps or `.DS_Store`,
matched on real file content so a catch-all 200 page never counts, with env key names but never values in the evidence
(CRITICAL for env, git and dumps); `CAN-12` an unknown page or `/api/` path shows a stack trace or debug page (MEDIUM)
or names a secret variable (HIGH); `CAN-13` a redirect parameter (found in the page's links, plus `/login?next=` and
similar) sends a 3xx to `https://evil.gantry.test` (MEDIUM); `CAN-14` an inert `<gx…>` tag sent in the page's own GET
parameters comes back unescaped in HTML (HIGH); `CAN-15` `GET /graphql?query={__schema…}` returns the schema (HIGH).
It also fetches up to six of the page's own JS bundles and runs the batch of live-data checks: `CAN-16` the public
Supabase URL + anon key (or Firebase config) shipped in that JavaScript actually reads private rows over `/rest/v1`
(RLS off) or a Firebase Realtime Database / storage bucket is world-readable — the single most common data-leak in
AI-built apps (Lovable CVE-2025-48757, Moltbook); evidence lists table and column names, never a stored value (CRITICAL;
Firebase storage listing HIGH). `CAN-18` a `/mcp`, `/sse` or `/api/mcp` endpoint answers (SSE stream or JSON-RPC body)
with no auth — Gantry opens it but never lists or calls a tool (HIGH). `CAN-24` an admin/API-docs/dev surface is live
without auth: OpenAPI JSON, Swagger UI, a GraphQL IDE, Prisma/Supabase Studio, Next.js dev-mode HMR, Spring Actuator or
Go pprof, each gated on a content signature so a generic 200 SPA page never counts (HIGH, GraphQL IDE MEDIUM). `CAN-17`'s
Next.js/React version is read from those bundles in this mode.
When ownership was proven with the organisation-wide DNS TXT (`_gantry-verify.<domain>`, which covers every subdomain),
probe mode also runs the domain-recon pair from certificate-transparency logs: `CAN-20` a subdomain whose CNAME points at
an unclaimed SaaS host (Vercel, Netlify, GitHub Pages, Heroku, S3, Azure, Fastly, Shopify, Surge) — confirmed by the
provider's "no such app" page or a CNAME target with no address, i.e. a subdomain-takeover risk (CRITICAL); and `CAN-21` a
forgotten `staging.`/`dev.`/`preview.`/`qa.` environment that answers a plain GET with a real page and no auth (HIGH). A
single-host proof (the well-known file) doesn't authorise probing sibling subdomains, so the pair is skipped there.
Every probe request is a GET with no cookies or auth, an honest `gantry-canary/<version>` User-Agent, 150 ms apart, at
most 120 in all. Before any request, a non-loopback site must prove ownership: `https://<host>/.well-known/gantry-verify.txt`
containing the line `gantry-verify=<token>`, or a DNS TXT record with that value at `_gantry-verify.<host>` (or
`_gantry-verify.<domain>` for every subdomain). The token is made per host on first use and kept in
`~/.gantry/site-tokens.json`; CI passes it as `GANTRY_SITE_TOKEN`. Without proof the command prints those instructions
and exits 2. `gantry attack --allow-remote` uses the same proof. The daily workflow stays passive.

`gantry init --ci` also writes `.github/workflows/gantry-canary.yml`, which runs it daily against the repository
variable `GANTRY_CANARY_URL` (the job is skipped until that is set) and keeps **one** issue labelled
`gantry-canary` open while anything fails, and closes it only on a run where every check ran and passed. It needs only `issues: write` and never commits.

## `roast`: public and shareable

```jsonc
{
  "schemaVersion": 1,
  "mode": "roast",
  "repo": { "owner": "acme", "name": "app" },
  "score": 42,
  "verdict": "Won't survive launch",            // Survives launch | Shaky | Won't survive launch
  "pillars": [
    { "pillar": "Security", "score": 0, "line": "Your database has an open-door policy." },
    { "pillar": "Privacy", "score": 71, "line": "Personal data is wandering further than it should." },
    { "pillar": "Legal", "score": 80, "line": "The legal paperwork hasn't caught up with the code." },
    { "pillar": "Cost", "score": 100, "line": "No runaway bills spotted." }
  ],
  "counts": { "critical": 3, "high": 5, "medium": 2 },
  "lines": ["…up to 3 canned lines per pillar…"],
  "cardSvg": "<svg …1200×630…>",
  "generatedAt": "2026-10-21T12:00:00.000Z"
}
```

**Safety rule (don't break it on the site either):** a roast never contains file paths, route URLs, line numbers,
table names, secrets, vendor keys or exploit steps. Every string is canned copy from
`packages/core/src/check/roast-lines.ts`, a number, or the repo's `owner/name`. The card is built from rule IDs only,
and a test fails if any finding's file, evidence or route reaches the SVG or the JSON. If the site adds copy, keep
it non-specific: punch at the code, never the person, and make no "hacked"/"breach" claims.

## Certificates and the badge

**Central public key** (raw Ed25519, base64url; the JWK `x`). The verify page trusts only this key:

```
cVt0WDM18pzsMSIqKTACaJrceJ_cX6DSVB5xZHbG7uY
```

```js
const key = await crypto.subtle.importKey(
  "jwk", { kty: "OKP", crv: "Ed25519", x: "cVt0WDM18pzsMSIqKTACaJrceJ_cX6DSVB5xZHbG7uY" },
  { name: "Ed25519" }, false, ["verify"]);
// fragment = "<base64url body>.<base64url signature>" from https://usegantry.app/verify#…
const ok = await crypto.subtle.verify({ name: "Ed25519" }, key, sigBytes, bodyBytes);
const verified = ok && JSON.parse(bodyText).issuer === "gantry-ci";
```


- `gantry clear` writes `LAUNCH_CERTIFICATE.{html,pdf}` and `.gantry/cert.url`
  (`https://usegantry.app/verify#<base64url canonical JSON>.<base64url Ed25519 signature>`).
- The payload's `issuer` is `"self-signed"` (a local key) or `"gantry-ci"` (central signer). For `gantry-ci`,
  `repository`, `commitSha`, `runId`, `workflowRef` and `signedAt` come from the verified GitHub OIDC token.
  `suppressed` counts findings hidden by `gantry-ignore` or `ignoreRules`; show it.
- The verify page should show **Verified** only when the signature checks against the central public key **and**
  `issuer === "gantry-ci"`. Label everything else "Self-signed".
