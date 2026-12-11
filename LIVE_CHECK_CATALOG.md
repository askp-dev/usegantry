# Live check catalog: `canary` and `attack`

Every live check Gantry runs or plans to run against a deployed or local app. Written 2026-12-10, after the CAN-06..15 and PT-07..18 work, to steer what to build next. Static rules (`RULES_SPEC.md`) are listed only where a live check confirms them.

## Why these checks, now

The threat picture for small, AI-built web apps in 2025–2026, and what it means for Gantry:

| Trend | Evidence | What Gantry should do live |
|---|---|---|
| Public Supabase/Firebase keys with no row-level security are the #1 breach cause for AI-built apps | Moltbook (Feb 2026: 1.5 M tokens and 35 k emails via a Supabase key in client JS, RLS never enabled); Lovable CVE-2025-48757; SupaExplorer's Jan 2026 scan (~11 % of 20 k launches exposed Supabase credentials in frontend code); Symbiotic's scan (39 of 1,072 apps fully readable) | Pull the public key from the live bundle and test what it can read (CAN-16) |
| Framework RCEs and auth bypasses get exploited within days | React2Shell, CVE-2025-55182 / Next.js CVE-2025-66478 (CVSS 10, exploited in the wild, Dec 2025); Next.js May 2026 release (13 advisories, mostly middleware/proxy auth bypasses); CVE-2025-29927 `x-middleware-subrequest` bypass; median CVE→KEV time fell to ~12 days in 2026 | Fingerprint framework versions against known-exploited CVEs (CAN-17); probe middleware bypasses (PT-24) |
| KEV web weaknesses are led by command injection, path traversal, XSS, SQLi, deserialization | Secondary analyses of the CISA KEV catalog, 2025–2026 (web share of additions up to ~49 % in 2026) | Inert canaries for each injection class (PT-07 built; PT-27, PT-28 planned) |
| BOLA/IDOR and SSRF dominate API attacks; SSRF is used to steal cloud metadata credentials | OWASP API Top 10; 2026 API security reports; MLflow CVE-2026-64849 (SSRF via redirect/DNS re-resolution) | PT-03 built; vertical privilege (PT-29), SSRF to metadata (PT-26) |
| Internet-facing MCP servers with no auth, tool poisoning, command injection | Trend Micro (492 open MCP servers); "Exposed by Design" 2026 study (380 of 414 with auth weaknesses); CVE-2025-6514 (mcp-remote, 9.6); CVE-2026-33032 (nginx-ui MCP auth bypass, exploited) | Find exposed MCP endpoints and list their tools without calling them (CAN-18) |
| Agent and LLM abuse: goal hijack, indirect prompt injection, cost exhaustion | OWASP Top 10 for Agentic Applications 2026 (ASI01 goal hijack); EchoLeak; prompt-injection reports up sharply | PT-05 built; PT-15/16/17 (Sprint 24), unauthenticated model spend (PT-30), model output rendered as HTML (PT-31) |
| Self-propagating npm worms steal CI and cloud secrets | s1ngularity (Aug 2025), Shai-Hulud (Sep 2025, 500+ packages), Shai-Hulud 2.0 (Nov 2025), Mini Shai-Hulud / @antv / TanStack (May 2026), Red Hat "Miasma" (Jun 2026), ChainDrop (Aug 2026, 400+ packages incl. keyv, cache-manager) | Mostly static (DEP-*, CI-*); live: compromised third-party scripts on the page (CAN-19) and secrets in shipped bundles (PT-06 built) |

Sources: [Wiz on Moltbook via TechRadar](https://www.techradar.com/pro/security/ai-agent-social-media-network-moltbook-is-a-security-disaster-millions-of-credentials-and-other-details-left-unsecured), [SupaExplorer Jan 2026](https://supaexplorer.com/cybersecurity-insight-report-january-2026), [Symbiotic scan](https://symbioticsec.ai/blog/we-scanned-1-072-vibe-coded-apps-98-had-security-flaws), [Next.js CVE-2025-66478](https://nextjs.org/blog/CVE-2025-66478), [Wiz React2Shell](https://www.wiz.io/blog/critical-vulnerability-in-react-cve-2025-55182), [Next.js May 2026 release](https://vercel.com/changelog/next-js-may-2026-security-release), [KEV 2026 analysis](https://www.stingrai.io/blog/cisa-kev-catalog-statistics-2026), [API security 2026](https://www.appsecure.security/blog/state-of-api-security-common-misconfigurations), [MCP security stats 2026](https://www.practical-devsecops.com/mcp-security-statistics-2026-report/), [Exposed by Design](https://arxiv.org/pdf/2608.00150), [OWASP Agentic Top 10 2026](https://genai.owasp.org/resource/owasp-top-10-for-agentic-applications-for-2026/), [Microsoft on Mini Shai-Hulud](https://www.microsoft.com/en-us/security/blog/2026/05/20/mini-shai-hulud-compromised-antv-npm-packages-enable-ci-cd-credential-theft/), [Microsoft on ChainDrop](https://www.microsoft.com/en-us/security/blog/2026/08/04/chaindrop-supply-chain-compromise-anatomy-self-propagating-worm/). Several figures come from vendor blogs; treat counts as approximate.

## Tiers and safety laws

| Tier | Command | What it may send | Gate |
|---|---|---|---|
| **P** passive | `canary <url>` | What a browser visit sends: GETs with no cookies, one foreign `Origin`, TLS handshakes, public DNS and certificate-transparency lookups | None. Safe to run daily on production |
| **R** probe | `canary --probe` | GETs to guessed paths and with inert parameters; read-only API calls with the site's own *public* keys; ≤ 60 requests, 150 ms apart, honest User-Agent | Ownership proof for non-local hosts |
| **A** attack-read | `attack` | Requests driven by the repo's routes: GETs, OPTIONS, malformed bodies, forged-but-invalid tokens | Loopback, or `--allow-remote` + ownership |
| **M** attack-mutate | `attack --allow-mutations` | Requests that can create or change data, using a throwaway test account | All of the above + `--allow-mutations` (+ `--session-cookie` where a login is needed) |

Laws for every check: inert payloads only (marker tags, `.invalid` addresses, `.test` origins, comment-only scripts); never time-based or resource-exhausting payloads except the capped localhost ramps in Sprint 24; never store or print a secret value (names and prefixes only); never exploit a known RCE, only fingerprint the version; anything a check uploads or creates is listed for cleanup.

## The catalog

Status: ✅ built · 🟡 partly built · ⏳ planned (sprint) · 🆕 new from this review. Severity is the highest the check reports.

### 1. Transport, certificates and domain

| ID | Check | Tier | Sev | Status |
|---|---|---|---|---|
| CAN-01 | Certificate trusted, matching, not expiring | P | CRIT | ✅ |
| CAN-02 | http:// redirects to https:// | P | CRIT | ✅ |
| CAN-03 | HSTS on with a long max-age | P | HIGH | ✅ |
| CAN-08 | www/apex twin has a valid certificate and redirects | P | HIGH | ✅ |
| CAN-10 | SPF and DMARC stop email spoofing | P | HIGH | ✅ |
| PT-11 | DKIM for the sending provider (selector from the repo) | A | HIGH | ✅ |
| CAN-20 | **Dangling DNS / subdomain takeover**: subdomains from certificate transparency whose CNAME points at an unclaimed Vercel, Netlify, Heroku, GitHub Pages, S3, Azure or Fly target (fingerprint the provider's "no such app" page) | P | CRIT | ✅ |
| CAN-21 | **Forgotten environments**: `staging.`, `dev.`, `preview.`, `*-git-*.vercel.app` hosts from CT logs that answer without auth | P | HIGH | ✅ |
| CAN-22 | Legacy TLS 1.0/1.1 accepted (needs an OpenSSL client that can offer them; skip, never pass, when it can't) | P | MEDIUM | ✅ |

### 2. Browser-side headers and page integrity

| ID | Check | Tier | Sev | Status |
|---|---|---|---|---|
| CAN-04 | CSP present | P | MEDIUM | ✅ |
| CAN-05 | Frame protection and nosniff | P | MEDIUM | ✅ |
| CAN-06 | CORS never grants credentials to any origin (landing page) | P | HIGH | ✅ |
| CAN-07 | Login cookies Secure, HttpOnly, SameSite | P | HIGH | ✅ |
| CAN-09 | CSP actually blocks injected scripts | P | MEDIUM | ✅ |
| PT-08 | Credentialed CORS per API route | A | HIGH | ✅ |
| CAN-19 | **Compromised or unpinned third-party scripts**: page loads scripts from known-hijacked CDNs (polyfill.io-style list in `data/`), `@latest`/unversioned CDN URLs, or cross-origin scripts with no `integrity` from a host that isn't a major first-party SDK | P | HIGH | 🆕 |
| CAN-23 | Authenticated or user-specific responses cacheable by shared caches (`Cache-Control: public`/missing on pages that set cookies) | P | MEDIUM | ✅ |

### 3. Exposed data, secrets and admin surfaces

| ID | Check | Tier | Sev | Status |
|---|---|---|---|---|
| CAN-11 | `.env*`, `.git`, `.npmrc`, SQL dumps, `.DS_Store` served | R | CRIT | ✅ |
| PT-06 | Secrets and source maps in shipped JS bundles | A | CRIT | ✅ |
| CAN-16 | **Public BaaS key reads private data**: find the Supabase URL + anon key (or Firebase config) in the live JS bundle; list tables from PostgREST's OpenAPI root; `GET /rest/v1/<table>?select=*&limit=1` for each; Firebase RTDB `/.json?shallow=true` and Firestore `runQuery` limit 1; public storage bucket listing. Report row *counts and column names*, never values | R | CRIT | 🆕 (PT-01 does this only with keys passed in by hand) |
| CAN-18 | **Exposed MCP / agent endpoints**: `/mcp`, `/sse`, `/api/mcp` answering JSON-RPC `initialize` + `tools/list` without auth (never `tools/call`) | R | HIGH | 🆕 |
| CAN-24 | **Exposed admin, docs and dev surfaces**: `/admin`, `/_admin`, `/api/docs`, `/swagger.json`, `/openapi.json`, `/graphql` IDEs, Prisma Studio, Supabase Studio, Next.js dev mode in production (`/_next/webpack-hmr`, `__nextjs_original-stack-frame`), `/api/health` that dumps env | R | HIGH | 🆕 |
| CAN-12 | Error pages leak stack traces or secrets | R | HIGH | ✅ |
| PT-18 | Error leakage per route on malformed input | A | HIGH | ✅ |
| PT-23 | Leaked key still live (vendor read-only identity call) | A | CRIT | ⏳ 23 (opt-in) |

### 4. Known-exploited framework and platform versions

| ID | Check | Tier | Sev | Status |
|---|---|---|---|---|
| CAN-17 | **Version fingerprint vs known-exploited CVEs**: read the Next.js/React version from the shipped runtime chunk (`window.next.version`, build manifest), and WordPress/Drupal/Laravel/Strapi generator tags; compare with a dated `data/` table of exploited ranges (React2Shell CVE-2025-55182/66478, CVE-2025-29927, the May 2026 middleware bypass batch). Fingerprint only, never exploit | P | CRIT | 🆕 |
| PT-24 | **Middleware / proxy auth bypass**: for routes the repo protects in middleware, compare an anonymous GET with the same GET plus `x-middleware-subrequest`, path tricks (`/%2e/`, `//`, trailing `/`, case, `;`), i18n default-locale prefix and `x-forwarded-*` overrides. Bypass = protected content returned | A | CRIT | ✅ |

### 5. Authentication and sessions

| ID | Check | Tier | Sev | Status |
|---|---|---|---|---|
| PT-14 | Reset reveals which emails exist | A | HIGH | ✅ (`.invalid` address; known-vs-unknown with M) |
| PT-14b | Reset token reuse, expiry, sign-in before verifying (mail catcher) | M | HIGH | ⏳ 23 |
| PT-25 | **Forged JWT accepted**: send `alg: none`, a token signed with a guessed weak secret, and an expired token to authed routes; any 2xx = broken verification. With a test session, also try the session JWT re-signed with a public wordlist of weak secrets (offline, no requests) | A | CRIT | ✅ |
| PT-32 | Login brute-force throttling (N wrong passwords for a test account, capped at 20) | M | HIGH | ✅ (confirms SEC-15) |
| PT-33 | Logout and password change invalidate the old session | M | HIGH | ✅ |
| PT-34 | OAuth: `redirect_uri` accepts other hosts, `state`/PKCE missing on the authorize URL | A | HIGH | ✅ |

### 6. Access control

| ID | Check | Tier | Sev | Status |
|---|---|---|---|---|
| PT-01 | Supabase anon key reads tables (keys supplied) | A | CRIT | ✅ |
| PT-02 | Mutations run without auth | A | CRIT | ✅ |
| PT-03 | Cross-tenant IDOR | A | CRIT | ✅ |
| PT-09 | CSRF with the session cookie | M | HIGH | ✅ |
| PT-29 | **Vertical privilege**: a normal test session reaches admin routes (confirms SEC-17); `X-HTTP-Method-Override` and HEAD/OPTIONS tricks on protected routes | A/M | CRIT | ✅ |
| PT-35 | **Mass assignment**: PATCH the test user's own record with `role`, `is_admin`, `plan`, `credits` and read it back | M | CRIT | ✅ |
| CAN-15 | GraphQL introspection open | R | HIGH | ✅ |
| PT-36 | GraphQL batching / alias abuse and per-object authorization (queries built from the introspected schema, read-only) | A | HIGH | ✅ |

### 7. Injection and server-side request handling

| ID | Check | Tier | Sev | Status |
|---|---|---|---|---|
| CAN-13 | Open redirect | R | MEDIUM | ✅ |
| CAN-14 | Reflected XSS from the page's own parameters | R | HIGH | ✅ |
| PT-07 | Reflected XSS + SQL injection on repo GET routes | A | CRIT | ✅ (POST bodies ⏳) |
| PT-26 | **SSRF**: routes that fetch a user-supplied URL get a loopback canary listener URL (local) or `http://169.254.169.254/latest/meta-data/` / `metadata.google.internal` (proven staging); metadata signature or canary hit = SSRF. Also redirect-chain and DNS-rebinding style bypass of allowlists | A | CRIT | ✅ |
| PT-27 | **Path traversal**: file/path parameters get `../` variants; `root:x:0:0` or `[boot loader]` signature = traversal | A | CRIT | ✅ |
| PT-28 | **Command and template injection**: inert arithmetic canaries (`$((7*191))`, `{{7*191}}`, `${7*191}`) on params the repo passes to a shell or template; `1337` in the output = injection. No sleep/time payloads | A | CRIT | ✅ |
| PT-37 | NoSQL operator injection on login/search (`{"$ne": null}`) | M | CRIT | ✅ |
| PT-38 | Prototype pollution via JSON bodies (`__proto__` marker read back) | M | HIGH | ✅ |
| PT-13 | Active SVG/HTML upload served inline | M | HIGH | ✅ (oversize ⏳) |

### 8. AI features and agents

| ID | Check | Tier | Sev | Status |
|---|---|---|---|---|
| PT-05 | Prompt injection, system-prompt leak, no rate limit | A | HIGH | ✅ |
| PT-30 | **Unauthenticated model spend**: an AI route answers a 1-token request with no session (anyone can run up your bill) | M | HIGH | ✅ (confirms AI-04/FIN-05) |
| PT-31 | **Model output rendered as HTML**: ask the model to echo an inert tag; unescaped in the page = XSS through the model | M | HIGH | ✅ |
| PT-15 | Model outage handled gracefully (fault proxy) | A | MEDIUM | ⏳ 24 |
| PT-16 | Context overflow / token cap (denial of wallet) | A | HIGH | ⏳ 24 |
| PT-17 | Indirect prompt injection through ingested content and tool calls (agent goal hijack, OWASP ASI01) | A | HIGH | ⏳ 24 |

### 9. Privacy and consent

| ID | Check | Tier | Sev | Status |
|---|---|---|---|---|
| PT-12 | Trackers fire before consent (headless browser) | A | HIGH | ⏳ 24 |
| PT-19..20 | Mobile layout and accessibility (browser) | A | MEDIUM | ⏳ 24 |

### 10. Resilience

| ID | Check | Tier | Sev | Status |
|---|---|---|---|---|
| PT-21 | Database outage degrades gracefully (local compose only) | M | MEDIUM | ⏳ 24 |
| PT-22 | Capped load ramp (localhost only) | M | MEDIUM | ⏳ 24 |
| PT-39 | Oversized bodies rejected before they're read (2 MB, localhost/staging) | M | MEDIUM | ✅ (confirms FIN-04) |

### Static counterparts (not live)

The npm worm campaigns are caught before deploy, not on the live site: DEP-* (advisories, install scripts, typosquats, lockfile drift) and CI-* (unpinned actions, `pull_request_target`, OIDC publish scope, long-lived npm tokens). A worthwhile static follow-up: a dated "known-compromised versions" table for the 2025–26 worm waves, checked against the lockfile.

## Build order

> **Looking past the current catalog?** The forward plan to take Gantry full-spectrum — post-auth/field-level authz, identity lifecycle, payments, crypto/fail-open, agentic/MCP, cloud/CI/CD/container, and the two foundational upgrades (a multi-persona auth harness and a deployed-route inventory diff) — is in [SECURITY_ROADMAP.md](SECURITY_ROADMAP.md), prioritized with Phase 0 (fix false-pass/safety-gate bugs) first.

Ranked by how often the weakness causes real breaches in AI-built apps, then by how safely it can be checked:

1. **Batch 1 (canary, building now):** CAN-16 public BaaS key data exposure, CAN-17 exploited-version fingerprint, CAN-18 exposed MCP endpoints, CAN-24 exposed admin/docs/dev surfaces, CAN-19 compromised third-party scripts.
2. **Batch 2 (attack-read) — ✅ built (Sprint 23e):** PT-24 middleware bypass, PT-25 forged JWT, PT-26 SSRF, PT-27 path traversal, PT-28 command/template injection.
3. **Batch 3 (attack-mutate) — ✅ built (Sprint 23f):** PT-29 vertical privilege, PT-35 mass assignment, PT-30 unauthenticated model spend, PT-31 model output XSS, PT-32 login throttling.
4. **Batch 4 (domain recon) — ✅ built (Sprint 23g):** CAN-20 subdomain takeover, CAN-21 forgotten environments (both need certificate-transparency lookups; ownership via the registrable-domain TXT covers the subdomains).
5. **Batch 5 (canary passive) — ✅ built (Sprint 23h):** CAN-22 legacy TLS 1.0/1.1, CAN-23 authenticated responses cacheable by shared caches.
6. **Batch 6 (injection) — ✅ built (Sprint 23i):** PT-37 NoSQL operator injection, PT-38 prototype pollution, PT-39 oversized body (all behind `--allow-mutations`).
7. **Batch 7 (auth) — ✅ built (Sprint 23j):** PT-33 session invalidation on logout, PT-34 OAuth redirect_uri / missing state/PKCE.
8. **Batch 8 (GraphQL + email) — ✅ built (Sprint 23k):** PT-36 GraphQL alias/batch amplification, PT-11 DKIM for the sending provider.
9. Remaining leftovers (deferred, each needs extra infrastructure): PT-14b (a mail-catcher), PT-23 (opt-in key-validity callbacks to the vendor), and the Sprint 24 browser/fault-proxy harnesses.
