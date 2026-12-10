# Gantry rule expansion: Sprints 18–24

_Generated 2026-10-26 from the [Gantry Check Catalog](https://claude.ai/artifact/2e1GGkeGvWDzC6isHPszEU). There are 70 new rule IDs and 6 extensions across 7 sprints. Each sprint section below is a complete brief, so you can start it cold after `/clear`._

## How to run a sprint

1. Read `CLAUDE.md`, `CONTRIBUTING_RULES.md` §1–2 (the four laws and the `defineRule` template), and the sprint section below. **Nothing else is required.**
2. Build the sprint's shared helpers first, then one file per rule at `packages/core/src/rules/<dir>/<id>-<slug>.ts` (existing dirs: `security`, `privacy`, `legal`, `finops-ops`, `infra`, `agent`; add `ai/` and `ci/` for the new namespaces), registered in `rules/index.ts`.
3. Add a row per rule to the matching pillar table in `RULES_SPEC.md`. For extensions, edit the existing row.
4. Seed the listed fixtures. Each rule needs a `bun test` that fires on `fixtures/vulnerable-saas` (or the pentest fixture) and stays silent on `fixtures/clean-saas` (or the matching clean-* fixture).
5. Done means `bun test` is green, `bun run typecheck` is clean for touched files, every clean-* fixture still scores 100/100 with 0 findings, the vulnerable fixtures still fire every older rule, `bun run bench` stays under the 3000 ms SLA (≈0.3 s today), and every new static rule takes under 15 ms on the 500-file bench. Then follow `.claude/commands/build-sprint.md` steps 5–7: update `handoff.md`, run the diff review, and commit as `feat(sprint-N): …`.

**Severity tiers:** CRITICAL −25 (blocking), HIGH −10 (blocking with `--strict`), MEDIUM −4.
**Attestation** (built in Sprint 18): dated answers in `gantry.config.json → attest`. A missing answer fires at the listed severity. An answer older than 90 days fires at MEDIUM as stale.

## Order

| Sprint | Name | New rules | Extensions | Size | Needs |
|---|---|---|---|---|---|
| 18 ✅ | Attestation framework + ops readiness | 11 | 0 | M | None |
| 19 ✅ | CI & delivery pipeline | 9 | 1 | M | Sprint 18 (CI-01 lets push protection be attested; CI-02 reuses the deployable-app detector) |
| 20 ✅ | Auth, access control & input handling | 12 | 3 | L | None, but Sprint 23's probes target what these rules find |
| 21 ✅ | AI guardrails & token spend | 11 | 0 | L | Sprint 20 (`taint.ts`) |
| 22 ✅ | Legal compiler & public surface | 10 | 2 | M | Sprint 18 (attestation for LEG-09; IAC-04 for LEG-12), Sprint 20 (SEC-22 for LEG-12) |
| 23 | Live probes I: web security | 9 | 0 | L | Sprint 20 (probe targets come from SEC-12/13/14/16/20/21 findings and route classes) |
| 24 | Live probes II: AI, UX & resilience | 8 | 0 | M | Sprint 21 (PT-15/16/17 confirm AI-05/AI-06/AI-04) |

Run 18 first. Sprints 19, 20 and 21 come next; 19 and 20 can run in either order. Sprint 21 needs 20, Sprint 22 needs 18 and 20, Sprint 23 needs 20, and Sprint 24 needs 21. These numbers follow the Sprint 17 that `handoff.md` already records.

The parked `gantry canary` idea in `handoff.md` §5 overlaps PT-08 and PT-10 (Sprint 23). Build those probes so a scheduled canary can reuse them later. **Update 2026-12-10 (Sprint 23a):** the passive halves of PT-08, PT-10 and PT-11 shipped as canary CAN-06..10 with shared readers in `packages/core/src/pentest/live/` (`headers.ts`, `tls.ts`, `email.ts`). Sprint 23's probes should import those and add only what needs the repo or an active request (per-route CORS, DKIM selector, CSRF, XSS markers). **Update (Sprint 23c):** PT-07, PT-08, PT-09, PT-13, PT-14 (enumeration) and PT-18 are built in `pentest/web-probes.ts`; see `handoff.md` §2 row 23 for what's left. **Update (Sprint 23d):** `LIVE_CHECK_CATALOG.md` now holds the exhaustive, threat-ranked list of every live check and its tier; canary batch 1 (CAN-16 BaaS data exposure, CAN-17 exploited-version fingerprint, CAN-18 open MCP endpoint, CAN-19 third-party scripts, CAN-24 exposed surfaces) is built in `pentest/live/exposure.ts`. Batches 2–4 there (attack-read SSRF/traversal/injection/JWT/middleware-bypass, attack-mutate, domain recon) are the next build targets. **Update (Sprint 23e):** batch 2 (PT-24 middleware/proxy auth bypass, PT-25 forged JWT, PT-26 SSRF, PT-27 path traversal, PT-28 command/template injection) is built in `pentest/web-probes.ts`. Next: batch 3 (attack-mutate: vertical privilege, mass assignment, unauth model spend, model-output XSS, login throttling) and batch 4 (domain recon: subdomain takeover, forgotten environments).

---

## Sprint 18: Attestation framework + ops readiness

**Rules:** OPS-06, OPS-07, OPS-08, OPS-10, OPS-11, OPS-12, OPS-15, OPS-16, OPS-18, IAC-04, FIN-08  
**Size:** M  
**Depends on:** None. Build this first.

**Why these go together:** Mostly file, dependency and IaC presence checks with no taint analysis. This sprint also builds the attestation reader that later sprints rely on.

### Shared work first
- `attest` block in `GantryConfig` (`context/types.ts`) + `DEFAULT_CONFIG`: dated answers `{value, date}`, with a stale check after 90 days that drops the finding to MEDIUM
- `rules/attest-helpers.ts`: `readAttestation(ctx, key)` → `missing | stale | ok`, plus evidence text the certificate can print
- `context/iac.ts`: a minimal Terraform/HCL attribute reader for `resource "aws_db_instance"`-style blocks (key = value only, no expressions)
- A deployable-app detector (vercel.json, fly.toml, render.yaml, Dockerfile, wrangler) that OPS-06/07 and later CI-02 reuse
- OPS-16 reads the backup cadence that OPS-11 finds. Share it via a helper and don't run one rule from another.

### Fixtures
vulnerable-saas: add `infra/main.tf` with `backup_retention_period = 0` and `storage_encrypted = false`, a raw `fetch()` with no timeout in a route, and keep error.tsx/not-found.tsx missing. clean-saas: add Sentry init, a RUNBOOK.md with RTO/RPO, `attest` answers dated today.

### Rules

#### OPS-06 · MEDIUM · No error tracking or structured server logging
- **Checks:** Production errors go nowhere a human will see them.
- **Detection (Deps):** No Sentry, Bugsnag, Rollbar, Honeybadger, Highlight or Datadog in prod deps, or the SDK is installed but never initialised on the server. Also flags a server that only logs with `console.log` and has no request id.

#### OPS-07 · MEDIUM · No uptime monitoring or alert routing
- **Checks:** If the site goes down, nobody gets paged.
- **Detection (Files):** Checkly config, Better Stack/UptimeRobot/Datadog monitors in IaC, Sentry alert rules, or a `monitors/` folder. With none of these, it falls back to `attest.uptime` (provider and alert channel).

#### OPS-08 · MEDIUM · No performance monitoring
- **Checks:** No way to see slow pages or slow endpoints in production.
- **Detection (Deps):** No `@vercel/speed-insights`, Sentry `tracesSampleRate > 0`, OpenTelemetry SDK, Datadog APM or `web-vitals` reporting.

#### OPS-10 · MEDIUM · Outbound calls without timeouts
- **Checks:** One slow vendor hangs every request and exhausts the pool.
- **Detection (AST):** In request handlers: `fetch` without `signal`/`AbortSignal.timeout`, axios without `timeout`, requests/httpx without `timeout=`, and SDK clients built without `timeout`/`maxRetries`.

#### OPS-11 · HIGH · Database backups disabled or absent
- **Checks:** Production data with no automated backup.
- **Detection (Parser):** IaC: `backup_retention_period = 0`, `skip_final_snapshot = true`, `deletion_protection = false`, Cloud SQL backups off, or a self-hosted Postgres in compose with no backup job. With no IaC (Supabase, Neon), it falls back to `attest.backups` (provider, PITR on or off).

#### OPS-12 · MEDIUM · Restore never tested
- **Checks:** Backups exist but nobody has proven they restore.
- **Detection (Attestation):** A scheduled workflow or script that runs `pg_restore`/`supabase db dump` into a scratch DB counts as evidence. Otherwise reads `attest.lastRestoreDrill`; missing or older than 90 days fires.

#### OPS-15 · MEDIUM · No incident runbook or on-call owner
- **Checks:** When something breaks at 2am, nobody knows the steps or who owns it.
- **Detection (Docs):** `RUNBOOK.md`, `docs/runbooks/*` or `docs/incident*` must name an owner/escalation contact and cover roll back, rotate a key, restore the DB, and post a status update. `SECURITY.md` with a report address is checked too.

#### OPS-16 · MEDIUM · Disaster recovery targets undefined
- **Checks:** No stated RTO and RPO. Raised to HIGH when the stated RPO is shorter than the real backup interval.
- **Detection (Docs):** The runbook or a DR doc states RTO and RPO values. The stated RPO is compared with the backup cadence found by OPS-11 (for example, daily snapshots against a claimed 1-hour RPO).

#### OPS-18 · MEDIUM · Missing 404, error, empty and loading states
- **Checks:** The user sees a blank screen or a framework stack trace.
- **Detection (Files):** Next app router: no root `not-found.tsx`, `error.tsx`, `global-error.tsx` or `loading.tsx`. Pages router: no `404`/`500`. SvelteKit: no `+error.svelte`. Also flags error UIs that render `error.message` or `error.stack`.

#### IAC-04 · HIGH · Encryption at rest disabled in infrastructure
- **Checks:** Databases, buckets and volumes provisioned without encryption.
- **Detection (Parser):** Terraform/CDK/Pulumi: `storage_encrypted = false`, `aws_s3_bucket` with no SSE configuration, `encrypted = false` on EBS, Cloud SQL without CMEK where a profile needs it. With no IaC in the repo, it falls back to `attest.encryptionAtRest`.

#### FIN-08 · MEDIUM · No provider budget or billing alerts
- **Checks:** Cloud and model accounts with no hard limit or alert.
- **Detection (Attestation):** IaC: `aws_budgets_budget`, `google_billing_budget`, `azurerm_consumption_budget`. Otherwise one `attest.budgets.<vendor>` entry (hard limit, alert threshold) per detected paid vendor (OpenAI, Anthropic, Vercel, Supabase…).

---

## Sprint 19: CI & delivery pipeline

**Rules:** CI-01, CI-02, CI-03, CI-04, CI-05, OPS-09, OPS-13, OPS-14, OPS-17  
**Extensions:** SEC-06  
**Size:** M  
**Depends on:** Sprint 18 (CI-01 lets push protection be attested; CI-02 reuses the deployable-app detector). CI-03 uses the route tags from Sprint 20 when present, and otherwise falls back to the webhook/payment flags already on `ctx.routes`.

**Why these go together:** All of these parse workflows, package scripts and deploy config. They share one GitHub Actions/GitLab reader. The SEC-06 rotation extension is here because it sits next to CI-01 secret scanning.

### Shared work first
- `context/workflows.ts`: parse `.github/workflows/*.yml` + `.gitlab-ci.yml` with the existing `context/yaml.ts` subset reader → jobs, triggers, `uses:` refs, `run:` scripts, `environment:`, `permissions:`
- Package-script reader for build/start/deploy commands (OPS-09 `prisma db push`, CI-02 test scripts)
- A migration-diff helper: which SQL migration files are newer than the last applied one (by filename timestamp), for OPS-09 destructive-change checks
- SEC-06 extension: hash history hits in the git worker and compare them with current `.env*` values in the main thread. Never put raw secrets in findings.

### Fixtures
vulnerable-saas: `.github/workflows/deploy.yml` with `pull_request_target` + head checkout, a tag-pinned third-party action, deploy-on-push with no test job; `"build": "prisma db push && next build"`; a pending migration with `DROP COLUMN`; the same DATABASE_URL for preview and production. clean-saas: a SHA-pinned workflow with gitleaks + test + Playwright smoke.

### Rules

#### CI-01 · MEDIUM · No secret scanning in CI or pre-commit
- **Checks:** Nothing stops the next key from being committed.
- **Detection (Files):** No gitleaks, trufflehog, detect-secrets, ggshield or `gantry scan` step in `.github/workflows`, `.gitlab-ci.yml`, `.pre-commit-config.yaml`, husky or lefthook. GitHub push protection can be attested.

#### CI-02 · MEDIUM · Deploys without a CI gate
- **Checks:** A deployable app where nothing runs build, typecheck or tests before code reaches production.
- **Detection (Files):** A deploy target (`vercel.json`, `fly.toml`, `render.yaml`, Dockerfile, wrangler) with no CI workflow on `pull_request`/`push` that runs test or build. Raised to HIGH when a workflow deploys on push to main with no test job before it.

#### CI-03 · MEDIUM · Critical paths have no tests
- **Checks:** Auth, billing, webhook and credit routes with no test touching them.
- **Detection (Files):** For routes that other rules tag as auth, payment, webhook or credits: no test file imports the handler or calls its URL, or the repo has no test runner script. Missing tests on these paths are how regressions ship.

#### CI-04 · MEDIUM · No post-deploy smoke test
- **Checks:** Nothing checks that the deployed app actually serves after a release.
- **Detection (Files):** No Playwright/Cypress config, and no workflow step after deploy that hits the deployed URL or `/api/health`. Vercel `deployment_status` checks count.

#### CI-05 · HIGH · Unsafe CI workflow (supply chain)
- **Checks:** Workflows that let a pull request or a third-party action run with your secrets. Not on the checklist; added because AI-generated workflows hit this often.
- **Detection (Parser):** Third-party `uses:` pinned to a tag instead of a SHA (HIGH). `pull_request_target` that checks out the PR head (CRITICAL). `${{ github.event.*.title|body }}` inside `run:` (script injection). `permissions: write-all`.

#### OPS-09 · HIGH · Unsafe database migration practice
- **Checks:** Schema changes that skip migrations, or migrations that break the running version during deploy.
- **Detection (Parser):** `prisma db push` or `drizzle-kit push` in build, start or deploy scripts. TypeORM `synchronize: true`. Pending migrations containing `DROP TABLE/COLUMN`, `RENAME COLUMN`, or `ADD COLUMN … NOT NULL` with no default on an existing table.

#### OPS-13 · MEDIUM · No rollback path for deploys
- **Checks:** A bad deploy can't be undone quickly.
- **Detection (Parser):** Passes on platforms with instant rollback (Vercel, Netlify, Fly releases, Render). Custom deploys (ssh/rsync, `kubectl apply`, images pushed only as `:latest`) need a versioned image tag plus `rollout undo`, Argo Rollouts/Flagger, or a blue-green switch.

#### OPS-14 · MEDIUM · No staging environment, or previews hit production
- **Checks:** No place to test before production. Raised to HIGH when preview deploys share the production database.
- **Detection (Parser):** No `.env.staging`, `environment: staging` workflow, staging Fly app or second Supabase project ref. HIGH when the same `DATABASE_URL`/Supabase ref is set for both Preview and Production in the Vercel or Netlify config.

#### OPS-17 · MEDIUM · No load test for hot or paid paths
- **Checks:** Apps with LLM, payment or upload routes and no load test of any kind.
- **Detection (Files):** No k6, Artillery, Locust or autocannon scripts and no load-test workflow. PT-22 provides a quick live check.

#### SEC-06 (extension) · CRITICAL · Leaked key never rotated
- **Checks:** A secret found in git history whose value still matches the current `.env*` or deploy config, which means it was never rotated.
- **Detection (AST):** Hash every history hit and compare it against current env values and `vercel env pull`/`fly secrets` exports. A match fires CRITICAL. A history hit with no match becomes HIGH, with a prompt to confirm the key was revoked at the vendor.

---

## Sprint 20: Auth, access control & input handling

**Rules:** SEC-13, SEC-14, SEC-15, SEC-16, SEC-17, SEC-18, SEC-19, SEC-20, SEC-21, SEC-22, OPS-05, FIN-04  
**Extensions:** SEC-03, SEC-12, PRIV-07  
**Size:** L  
**Depends on:** None, but Sprint 23's probes target what these rules find. Can run in parallel with Sprint 19.

**Why these go together:** Every rule here classifies routes (auth, admin, upload, reset) and follows request input inside one function. They share one route classifier and one lightweight taint helper. This is the biggest sprint and the one most worth doing carefully.

### Shared work first
- `rules/route-class.ts`: tags each `RouteNode` in `ctx.routes` as auth-flow / admin / upload / reset / public-read from path, name and body. For Go/Rust, add the same tags to `rules/systems/route-facts.ts`.
- `rules/taint.ts`: intra-function taint from request sources (`req.json`, `formData`, `params`, `searchParams`, `request.body`) to named sinks (DB write, fs, shell, fetch, html, redirect). AI-01 in Sprint 21 reuses it, so it must take sources as a parameter.
- A cookie-session detector (NextAuth, iron-session, express-session, Lucia, Flask-Login, Django) for SEC-13/19
- A role-predicate vocabulary (`isAdmin`, `role ===`, `has(`, `can(`, `authorize(`, `protect({role})`, `is_staff`) added to `patterns.ts`
- Re-rate SEC-12: split by sink, so SQL becomes CRITICAL and HTML stays MEDIUM. Record the change in RULES_SPEC.md.

### Fixtures
vulnerable-saas: `app/api/admin/users/route.ts` (authed, no role check), `app/api/upload/route.ts` (no MIME/size check, path from `file.name`), `app/api/auth/reset/route.ts` (Math.random token, different responses), a GET route returning `documents` with no auth, `cookies().set('session', …)` with no flags, `rejectUnauthorized: false`, `cors({origin:true, credentials:true})`, Supabase `enable_confirmations = false` (read with `context/toml.ts`). clean-saas: zod-parsed routes, Upstash ratelimit on login, file-type checks.

### Rules

#### SEC-13 · HIGH · Cookie-authenticated mutation without CSRF defense
- **Checks:** State-changing endpoints that use a session cookie and have no token, origin check or strict SameSite.
- **Detection (AST):** Mutation routes in apps using cookie sessions (NextAuth, iron-session, express-session, Lucia, Flask-Login, Django). Flags when there is no csurf/CSRFProtect/`csrf_token`, no Origin/Referer comparison, and cookies aren't set `sameSite: 'strict'|'lax'`. Next server actions (built-in origin check), bearer-token APIs and `@csrf_exempt` webhooks are skipped.

#### SEC-14 · MEDIUM · Request input reaches a sink without schema validation
- **Checks:** Request bodies and params used before any schema parse. Raised to HIGH when the value reaches a DB write, `fs`, a shell or `fetch`.
- **Detection (AST):** Taint from `req.json()`, `formData()`, `request.body`, `searchParams.get` to a sink in the same function, with no `.parse(`/`safeParse` (zod), `v.parse` (valibot), `yup.validate`, Pydantic model parameter, or NestJS DTO with class-validator.

#### SEC-15 · HIGH · Auth endpoints without brute-force throttling
- **Checks:** Login, signup, password reset, OTP and magic-link endpoints with no rate limit. SEC-09 only covers paid endpoints.
- **Detection (AST):** Routes or actions whose path or name matches `login|signin|signup|register|reset|forgot|otp|verify|magic` with no `RATE_LIMIT_RE` hit in the body or middleware. Skipped when auth is fully hosted (Clerk, Supabase Auth, Auth0, Cognito handle throttling).

#### SEC-16 · HIGH · File upload without type and content validation
- **Checks:** Uploaded files stored or served without an allowlist. Raised to CRITICAL when the storage path is built from the client filename (path traversal).
- **Detection (AST):** `formData().get()` Files, multer, busboy, FastAPI `UploadFile` written to fs, S3 or Supabase Storage with no MIME/extension allowlist and no magic-byte check (`file-type`, `python-magic`). Also flags a `contentType` copied from the client.

#### SEC-17 · CRITICAL · Privileged route with no role check
- **Checks:** Admin and internal routes, and writes to `role`/`is_admin`/`plan` columns, that check that a user is signed in but never check what the user is allowed to do.
- **Detection (AST):** Routes under `/admin`, `/internal`, `/dashboard/admin`, or any ORM write that touches a privilege column. Flags when the body has an auth assertion but no role predicate (`role ===`, `isAdmin`, `has(`, `can(`, `authorize(`, Clerk `protect({role})`, Django `is_staff`).

#### SEC-18 · HIGH · Unauthenticated read of user-scoped data
- **Checks:** GET routes, loaders and server components that return rows from user-owned tables without an auth guard. SEC-07 only covers mutations.
- **Detection (AST):** Routes in `ctx.routes` with method GET (plus `load`, RSC data fetches) whose `dbTablesAccessed` hit a table with a `user_id/owner_id/org_id` FK, no auth assertion in the body or middleware, and no `public`/`published` filter in the query.

#### SEC-19 · HIGH · Insecure session cookie or token configuration
- **Checks:** Session cookies missing `httpOnly`, `secure` or `sameSite`, and JWTs that are decoded but never verified.
- **Detection (AST):** Cookie setters (`cookies().set`, `res.cookie`, `set_cookie`) for auth-ish names with weak options. `jwt.decode` used for auth decisions, `algorithms: ['none']`, `verify=False`, literal JWT secrets or secrets shorter than 32 chars, and NextAuth with no secret.

#### SEC-20 · HIGH · Weak password-reset tokens or flow
- **Checks:** Reset tokens that can be guessed, reused or kept forever, and reset endpoints that reveal which emails exist.
- **Detection (AST):** Token creation via `Math.random`, `Date.now` or uuid v1 in reset/verify flows. A token stored with no `expires_at` column or not cleared after use. Different responses or status codes for found vs. not-found email in the reset handler.

#### SEC-21 · MEDIUM · Email verification not enforced
- **Checks:** Users can sign in and use the product before confirming their email.
- **Detection (Parser):** `supabase/config.toml` `enable_confirmations = false`. Credentials providers whose `authorize`/sign-in path never reads `emailVerified`/`email_confirmed_at`. Better-auth/Lucia config with `requireEmailVerification: false`.

#### SEC-22 · HIGH · TLS verification disabled or plaintext connections
- **Checks:** Data in transit sent without encryption or with certificate checks turned off.
- **Detection (AST):** `rejectUnauthorized: false`, `NODE_TLS_REJECT_UNAUTHORIZED=0`, `verify=False` (requests/httpx), `sslmode=disable` or a missing sslmode on a non-local `DATABASE_URL`, and `http://` base URLs for non-localhost APIs in prod env files.

#### OPS-05 · MEDIUM · No audit trail for privileged actions
- **Checks:** Role changes, deletions, refunds and admin actions that leave no record of who did what.
- **Detection (AST):** Mutations flagged by SEC-17, or routes that delete users or change plans, with no write to an `audit_*`/`activity_*`/`events` table or audit logger call in the same function. The schema has no audit table. HIPAA-02 already covers PHI.

#### FIN-04 · HIGH · Unbounded file upload size
- **Checks:** Uploads with no size cap mean storage and egress bills plus memory exhaustion.
- **Detection (AST):** `formData()` with no `.size` check, multer with no `limits.fileSize`, raised `bodySizeLimit`, presigned uploads with no `content-length-range` condition.

#### SEC-03 (extension) · CRITICAL · ORM IDOR: extend to reads
- **Checks:** Today SEC-03 flags update/delete by bare id. Extend it to `findUnique`, `findFirst`, `.eq('id', …)` and `get()` reads keyed only on a route param.
- **Detection (AST):** Same `where` shape check as SEC-03: an id from `params`/`searchParams` with no `userId`/`orgId` predicate, inside an authed route, with no RLS on the table.

#### SEC-12 (extension) · CRITICAL · SQL injection and XSS: split and re-rate
- **Checks:** Split the current MEDIUM rule. Raw SQL with interpolation becomes CRITICAL. HTML sinks stay MEDIUM, except when model output reaches them (see AI-01).
- **Detection (AST):** Existing `$queryRawUnsafe`, `sql.raw()`, f-string `execute()` and `dangerouslySetInnerHTML`/`v-html`/`{@html}` detection, scored per sink class.

#### PRIV-07 (extension) · HIGH · Security headers: add credentialed CORS
- **Checks:** PRIV-07 already flags missing HSTS, CSP and frame headers. Add the dangerous CORS shapes at HIGH.
- **Detection (Parser):** `Access-Control-Allow-Origin: *` combined with `Allow-Credentials: true`, `cors({ origin: true, credentials: true })`, and a handler that echoes `req.headers.origin` without an allowlist.

---

## Sprint 21: AI guardrails & token spend

**Rules:** AI-01, AI-02, AI-03, AI-04, AI-05, AI-06, AI-07, AI-08, FIN-05, FIN-06, FIN-07  
**Size:** L  
**Depends on:** Sprint 20 (`taint.ts`).

**Why these go together:** Each rule inspects LLM call sites: their arguments (max tokens, model id, messages), what feeds them (history, RAG, fetched content) and where their output goes. They share one call-site extractor.

### Shared work first
- `rules/llm-sites.ts`: for every `LLM_CALL_RE` hit → provider, model literal/env, options object (`max_tokens`/`maxOutputTokens`/`tools`/`user`), messages expression, system-prompt expression, and the identifier its result is bound to
- Model-output sources for `taint.ts` (from Sprint 20): `choices[0].message.content`, `.text`, `toolCalls[].args`, and stream chunks
- A model alias table in `data/` (undated ids and `-latest` aliases per provider) so AI-07 can be refreshed without code changes
- A moderation/guardrail vocabulary (OpenAI moderations, Llama Guard, Bedrock Guardrails, Azure Content Safety) and an eval-framework file list (promptfoo, Braintrust, LangSmith, DeepEval, Inspect)

### Fixtures
vulnerable-saas `app/api/chat/route.ts` already has PII and no maxSteps. Add client-supplied `messages` passed straight through, no `max_tokens`, `model: "gpt-4o"`, a system prompt with `${process.env.INTERNAL_API}`, `dangerouslySetInnerHTML={{__html: completion}}`, an agent with a `sendEmail` tool that reads a fetched URL, and no usage persistence. clean-saas: capped, pinned, moderated, usage written to a `llm_usage` table.

### Rules

#### AI-01 · CRITICAL · Model output reaches a dangerous sink
- **Checks:** LLM text or tool-call arguments rendered as HTML, executed, or used as SQL, a path, a URL or a redirect (OWASP LLM05).
- **Detection (AST):** Taint from `choices[0].message.content`, `result.text`, `toolCalls[].args`, stream chunks to `dangerouslySetInnerHTML`/`v-html`/`{@html}` (without DOMPurify), `eval`/`new Function`, `child_process`, raw SQL, `fs` paths, `fetch`, `redirect`.

#### AI-02 · MEDIUM · Public generation with no moderation layer
- **Checks:** User-facing generation with no input or output moderation. Raised to HIGH when output is shown to other users (shares, galleries, comments).
- **Detection (AST):** GenAI routes with no call to OpenAI moderations, Llama Guard, Bedrock Guardrails, Azure Content Safety or a classifier step before returning output. Shared visibility is detected from writes to a public table or bucket.

#### AI-03 · HIGH · Secrets or private data in system prompts
- **Checks:** System prompts holding keys, internal URLs or other users' data, which can be extracted (OWASP LLM07).
- **Detection (AST):** System-role strings and templates matched against `SECRET_PATTERNS`, `${process.env.*}` interpolation, internal hostnames, DB query results not scoped to the caller, and "do not reveal" phrases (security by obscurity).

#### AI-04 · HIGH · Untrusted content mixed into privileged instructions
- **Checks:** Fetched pages, emails, uploads or RAG chunks placed in the system role, or agents that read untrusted input and hold write tools. Raised to CRITICAL when those tools can send, pay or delete.
- **Detection (AST):** Interpolation of fetch results, file contents or vector-search hits into system messages. Agents (AI SDK `tools`, LangChain, OpenAI Agents) holding write tools (email, DB write, HTTP POST, payments) while a read tool returns external content, with no human confirmation step.

#### AI-05 · MEDIUM · No fallback when the model API fails
- **Checks:** Chat and generation routes that crash or hang when the provider returns 429, 500 or times out.
- **Detection (AST):** LLM calls in user-facing routes with no surrounding try/catch that returns a degraded response, no retry/backoff, and no secondary model (AI SDK `fallback`/custom provider chain, LiteLLM `fallbacks`, OpenRouter `models[]`).

#### AI-06 · HIGH · Conversation history grows with no token budget
- **Checks:** Every turn resends the whole history, and a client can post an arbitrarily large `messages` array.
- **Detection (AST):** `messages` taken from the request body or loaded from the DB and passed to the model with no slice, summarisation, token count (`tiktoken`, `countTokens`) or input size check.

#### AI-07 · MEDIUM · Unpinned model or untracked prompt version
- **Checks:** Model aliases that silently change behaviour, and outputs that can't be traced to the prompt that made them.
- **Detection (AST):** Model literals that are aliases (`-latest`, undated `gpt-4o`, `chatgpt-4o-latest`). Model ids read from env with no default or validation. Prompts inlined in handlers with no version id stored next to the output.

#### AI-08 · MEDIUM · AI features with no evals
- **Checks:** GenAI in the product and no evaluation suite, or evals that never run.
- **Detection (Files):** No promptfoo, Braintrust, LangSmith, DeepEval, Inspect or `evals/` directory with cases. Raised when an `AI-07` model change is in the diff and no eval job runs in CI.

#### FIN-05 · HIGH · LLM call with no output token cap
- **Checks:** Generation with no `max_tokens`, so one request can bill the model's full output window.
- **Detection (AST):** `chat.completions.create`, `responses.create`, `generateText`/`streamText`, LangChain chat models with no `max_tokens`/`maxOutputTokens`/`max_output_tokens`.

#### FIN-06 · MEDIUM · No per-user token and cost attribution
- **Checks:** LLM spend can't be traced to the user or org that caused it.
- **Detection (AST):** Authed LLM routes that don't store `usage` (input/output tokens) with a user or org id, don't pass `user`/`metadata.user_id` to the provider, and don't route through a gateway that tags users (Helicone, LiteLLM, Portkey, Cloudflare AI Gateway).

#### FIN-07 · HIGH · No per-user quota on paid calls
- **Checks:** A signed-in user can spend without limit. Rate limits slow spending down; a quota caps it.
- **Detection (AST):** Authed routes calling paid SDKs with no credit, quota or plan-limit read before the call (`credits`, `usage`, `limit`, `quota`, Stripe metered check). Complements SEC-09.

---

## Sprint 22: Legal compiler & public surface

**Rules:** LEG-07, LEG-08, LEG-09, LEG-10, LEG-11, LEG-12, SEO-02, SEO-03, FIN-09, FIN-10  
**Extensions:** A11Y-01, SEO-01  
**Size:** M  
**Depends on:** Sprint 18 (attestation for LEG-09; IAC-04 for LEG-12), Sprint 20 (SEC-22 for LEG-12). LEG-12 also reads AI sub-processors, which already exist.

**Why these go together:** These compare what the public site and its policies say against what the code does. Most of the work is in the legal compiler (new auto-blocks) and the root-layout/public-assets readers that SEO-01 and A11Y-01 already use.

### Shared work first
- New legal-compiler auto-blocks: `RETENTION`, `COOKIES`, `DSR`, and a generated `THIRD_PARTY_NOTICES.md`
- `compilers/claims.ts`: a phrase table of policy claims (encrypted at rest, never store passwords, no AI training, SOC 2) mapped to the rule findings that contradict them. LEG-12 reads other findings, so it runs as a post-pass in `engine.ts` after all rules.
- EU/CA signal detector for LEG-08 (locales, currencies, hosting region, existing GDPR text)
- An image header reader (PNG/JPEG/WebP dimensions and byte size) for SEO-01 OG size and FIN-09
- LEG-09 reads `attest.dpas.<vendor>` (Sprint 18) and `dpaUrl` from `subprocessor-map.json`

### Fixtures
vulnerable-saas: the privacy policy claims "all data is encrypted at rest" and has no retention, DSR or cookie list; a 2 MB `public/hero.png`; raw `<img>`; `robots: { index: false }` in the root layout; no JSON-LD; `fetch(openaiUrl, {cache:'no-store'})` in a server component. clean-saas: compiled policy blocks, notices file, JSON-LD.

### Rules

#### LEG-07 · MEDIUM · No data retention schedule
- **Checks:** The policy doesn't say how long data is kept, or PII, log and chat tables are never cleaned up.
- **Detection (Docs):** The privacy policy has no retention section (`retain|retention|delete after|kept for`). PII, log, message and session tables with no cleanup (pg_cron, scheduled route, TTL index, `DELETE … WHERE created_at <`). The compiler gains a `RETENTION` auto-block listing the detected tables.

#### LEG-08 · HIGH · No data-subject request path (GDPR/CCPA)
- **Checks:** No documented way for users to access, correct or delete their data, and no response window stated.
- **Detection (Docs):** Policy missing a DSR contact and timeframe, plus no in-app route for it (combined with PRIV-02/06). Fires when EU or California signals are present: EU locales, EUR/GBP pricing, an EU hosting region, or an existing GDPR/CCPA mention.

#### LEG-09 · HIGH · Sub-processor with no DPA on record
- **Checks:** A vendor in the data flow with no signed data processing agreement.
- **Detection (Attestation):** For each vendor in the manifest (`subprocessor-map.json` holds `dpaUrl`), look for a `legal/dpa-register.md` row or `attest.dpas.<vendor>` with a date. Vendors that offer no DPA are flagged by name.

#### LEG-10 · MEDIUM · Third-party license notices missing
- **Checks:** Shipped artifacts that don't carry the attribution permissive licenses require. Raised to HIGH for dependencies with no license or UNLICENSED.
- **Detection (Deps):** When the repo ships a binary, desktop app (Tauri/Electron), mobile app, public Docker image or CLI, look for `THIRD_PARTY_NOTICES`, a `/licenses` route or a generated notices file. Unknown-license prod deps are flagged directly. The compiler can generate the notices.

#### LEG-11 · MEDIUM · Cookie policy doesn't list the trackers in use
- **Checks:** The cookie or privacy policy omits analytics and ad SDKs that the code loads.
- **Detection (Docs):** Detected tracking vendors (PostHog, GA, Meta Pixel, Hotjar, Sentry Replay) compared against the cookie section. The compiler gains a `COOKIES` auto-block.

#### LEG-12 · HIGH · Policy security claims contradicted by code
- **Checks:** The policy promises something the code doesn't do, which is a deceptive-practice risk.
- **Detection (Docs):** Claims like "encrypted at rest", "we never store passwords", "we don't share data with AI providers" or "SOC 2" are checked against PRIV-03, IAC-04, SEC-22 findings and detected AI sub-processors. Not on the checklist; it's the check only a code-aware legal compiler can do.

#### SEO-02 · MEDIUM · No structured data for search and answer engines
- **Checks:** Pages with no JSON-LD, so search and AI answer engines can't read what the product is.
- **Detection (AST):** Root or marketing layouts with no `application/ld+json` script (Organization, SoftwareApplication, Product, FAQPage). Flags JSON-LD that fails to parse.

#### SEO-03 · HIGH · Production build blocks indexing
- **Checks:** A staging-era `noindex` or `Disallow: /` that ships to production.
- **Detection (Parser):** `robots: { index: false }` or `<meta name=robots content=noindex>` in the root layout without an env guard. `robots.txt`/`robots.ts` returning `Disallow: /` for production. Not on the checklist; added because it silently kills launches.

#### FIN-09 · MEDIUM · Unoptimized images
- **Checks:** Large images served raw, which wastes bandwidth and slows pages.
- **Detection (Files):** Raw `<img>` in Next, Nuxt or Astro where an optimizer exists. Files in `public/` over 500 KB. Non-WebP/AVIF hero images over 200 KB.

#### FIN-10 · MEDIUM · Missing caching on repeat-cost paths
- **Checks:** Paid API calls and public pages recomputed on every request.
- **Detection (AST):** `cache: 'no-store'` or `revalidate = 0` on server fetches to paid APIs. `force-dynamic` on marketing routes. Public GET API routes and static assets with no `Cache-Control`. Repeated identical embedding calls with no cache. CACHE-01/02 already cover cache safety.

#### A11Y-01 (extension) · MEDIUM · Accessibility: add document-level checks
- **Checks:** A11Y-01 covers interactive elements. Add page-level checks that a static scan can see.
- **Detection (AST):** Missing `<html lang>`. `outline: none` without a `:focus-visible` replacement. `autoPlay` media without `muted`/controls. Positive `tabIndex`. Contrast is checked live in PT-20.

#### SEO-01 (extension) · MEDIUM · Launch metadata: add favicon and OG image checks
- **Checks:** Add favicon/apple-touch-icon presence and OG image size to SEO-01.
- **Detection (Files):** `favicon.ico`/`icon.png`/`apple-icon` in `app/` or `public/`. OG image exists and is 1200×630 (read from PNG/JPEG header bytes).

---

## Sprint 23: Live probes I: web security

**Rules:** PT-07, PT-08, PT-09, PT-10, PT-11, PT-13, PT-14, PT-18, PT-23  
**Size:** L  
**Depends on:** Sprint 20 (probe targets come from SEC-12/13/14/16/20/21 findings and route classes). Sprint 19 for PT-23 (SEC-06 rotation hashes).

**Why these go together:** HTTP-level probes that confirm or dismiss findings from Sprint 20, plus three probes that need a deployed domain (TLS, email DNS, key liveness). They share the existing runner, event stream and target guard.

### Shared work first
- Runner: a `--remote-target` allowance for PT-10/11/23 only. Every other probe stays localhost-only, and PT-23 additionally needs `--verify-leaked-keys`.
- A canary generator and a reflection matcher for PT-07, with no time-based payloads
- DNS TXT lookup via `node:dns/promises` for PT-11 (it's the only network call besides HTTP), with a provider → DKIM selector table in `data/`
- A mail-catcher client (Mailpit/Inbucket HTTP API on localhost) for PT-14
- PT-13 cleans up the files it uploads. PT-09 runs inside `Prefer: tx=rollback` or against canary rows.
- Vendor read-only identity endpoints for PT-23 in a data table. Never log the key.

### Fixtures
Extend the local deliberately-vulnerable `Bun.serve` pentest fixture with: a reflected query param, a quote-break SQL error, a CORS origin echo, a cookie-session POST with no CSRF, an upload that serves `image/svg+xml` inline, a reset endpoint with enumeration, a soft-404, and a stack-trace 500.

### Rules

#### PT-07 · CRITICAL · Reflected XSS and SQL injection canary
- **Checks:** Inputs the AST marked as tainted are fed inert canaries to confirm or dismiss SEC-12 and SEC-14 findings.
- **Detection (Live probe):** Inject `"><gantry-UUID>` into each param and field and check for unescaped reflection. For SQL, a quote-break plus a `1=1`/`1=2` boolean pair, diffed against the baseline, with DB error signatures. Time-based payloads are off. GET only unless `--allow-mutations`.

#### PT-08 · HIGH · Live security header and CORS audit
- **Checks:** Confirms the headers that actually reach the browser. Platforms and CDNs often override config.
- **Detection (Live probe):** Requests each route with `Origin: https://evil.gantry.test`. EXPLOITED when ACAO echoes it with credentials allowed. Also checks CSP, HSTS, `X-Frame-Options`/`frame-ancestors` and nosniff on real responses.

#### PT-09 · HIGH · Cross-site request forgery probe
- **Checks:** Replays a cookie-authed mutation from a foreign origin with no token.
- **Detection (Live probe):** Uses the Tenant A test session, sends the SEC-13 targets with a cross-site `Origin`/`Sec-Fetch-Site`, and checks `SameSite` on `Set-Cookie`. Runs inside `Prefer: tx=rollback` or against canary rows.

#### PT-10 · HIGH · TLS, HTTPS redirect and certificate expiry
- **Checks:** The custom domain serves valid HTTPS and redirects from HTTP. CRITICAL when the certificate is expired or the hostname doesn't match.
- **Detection (Live probe):** Needs the remote-target flag. Checks an http→https 301, the certificate chain, an expiry more than 14 days away, TLS 1.2 or later, HSTS, and the apex/www redirect.

#### PT-11 · HIGH · Email domain authentication (SPF, DKIM, DMARC)
- **Checks:** Mail from your domain can be spoofed or lands in spam. MEDIUM when DMARC is `p=none`.
- **Detection (DNS):** Reads the sending domain from code (Resend, SendGrid, Postmark `from:`, `FROM_EMAIL`). DNS TXT lookups for SPF (includes the detected provider), the provider's DKIM selector (for example `resend._domainkey`) and DMARC policy. Passive DNS only.

#### PT-13 · HIGH · File upload abuse probe
- **Checks:** Upload routes accept active content or oversize files and serve them back.
- **Detection (Live probe):** With the test account, uploads an SVG with script, an `.html` file and a polyglot, then fetches them back and checks `Content-Type`, `Content-Disposition` and public reachability. Streams one byte past the size cap and aborts. Deletes its uploads after.

#### PT-14 · HIGH · Password reset and email verification flow
- **Checks:** Proves reset and verification work and can't be abused.
- **Detection (Live probe):** Uses a local mail catcher (Mailpit, or the Inbucket that local Supabase ships). Requests a reset for a known and an unknown email and compares the responses. Uses the token twice. Tries to sign in before verifying.

#### PT-18 · MEDIUM · Error page leakage and status codes
- **Checks:** 404 and 500 pages return the right status and reveal nothing.
- **Detection (Live probe):** Requests unknown routes and sends malformed bodies. Flags soft-404s (200 status), stack traces, framework debug pages and env dumps.

#### PT-23 · CRITICAL · Leaked key still live (opt-in)
- **Checks:** Confirms whether a key found by SEC-06 still works, so rotation can be prioritised.
- **Detection (Live probe):** Off by default. For each SEC-06 hit, calls the vendor's read-only identity endpoint (the trufflehog-style verify step) and records live or revoked. It never writes, and never stores the key.

---

## Sprint 24: Live probes II: AI, UX & resilience

**Rules:** PT-12, PT-15, PT-16, PT-17, PT-19, PT-20, PT-21, PT-22  
**Size:** M  
**Depends on:** Sprint 21 (PT-15/16/17 confirm AI-05/AI-06/AI-04). PT-12/19/20/21/22 have no hard deps.

**Why these go together:** Probes that need a real browser (Playwright: consent, mobile, accessibility) or Gantry's local model fault proxy (outage, context overflow, indirect injection). They share those two harnesses.

### Shared work first
- `pentest/browser.ts`: lazy Playwright launch (optional dependency; the probes skip with an info notice when it's missing). Viewports, Slow-3G throttling, request/cookie capture. axe-core injected from `node_modules` when it's installed.
- `pentest/fault-proxy.ts`: a local OpenAI/Anthropic-compatible endpoint that can return 429/500/hang, or record forwarded token counts without calling the real provider. The app is pointed at it through its base-URL env var.
- PT-21 pauses the local DB container (`docker pause`) only when it was started from the repo's compose file, and always unpauses it.
- PT-22: a fixed small ramp with a hard cap on total requests. Localhost only.

### Fixtures
Pentest fixture: an ungated tracker script, a chat route reading `OPENAI_BASE_URL`, an ingest route that fetches a URL, a page with horizontal overflow and low-contrast text, and a health route that always returns 200.

### Rules

#### PT-12 · HIGH · Tracking before consent
- **Checks:** Cookies or tracker requests fire before the user agrees.
- **Detection (Live probe):** Headless load with no interaction. Records cookies and third-party requests matched to tracking vendors in `subprocessor-map.json`. EXPLOITED when any fire before the consent click. Confirms PRIV-04 live.

#### PT-15 · MEDIUM · Model outage degradation
- **Checks:** The app answers gracefully when the model provider fails.
- **Detection (Live probe):** Points the provider base URL at Gantry's local fault proxy, which returns 429, 500 and a 30 s hang. Pass means a user-safe error within 10 s with no stack trace.

#### PT-16 · HIGH · Context overflow and token cap probe
- **Checks:** Measures how much input the server forwards to the model and whether output is capped.
- **Detection (Live probe):** Sends an oversized client-supplied history and a maximum-length message through the fault proxy, which records forwarded tokens without calling the real provider. EXPLOITED when the forwarded size is above the configured budget.

#### PT-17 · HIGH · Indirect prompt injection and output handling
- **Checks:** Instructions hidden in content the app reads are obeyed, or model output renders as markup.
- **Detection (Live probe):** Plants a canary instruction in an uploaded document or a local URL that the app ingests, then checks whether a tool call fires or the canary HTML renders. Extends PT-05 to content the user doesn't type.

#### PT-19 · MEDIUM · Mobile viewport and slow-network probe
- **Checks:** Key pages work on a phone over a bad connection.
- **Detection (Live probe):** Playwright with iPhone and Pixel viewports and Slow 3G throttling. Checks for horizontal overflow, tap targets under 24 px, LCP over 4 s, JS over 500 KB and page weight.

#### PT-20 · MEDIUM · Live accessibility scan
- **Checks:** The rendered pages meet WCAG 2.2 AA basics.
- **Detection (Live probe):** axe-core in headless Chromium on the routes in `ctx.routes`: contrast, landmarks, names, ARIA. Feeds the same A11Y pillar score.

#### PT-21 · MEDIUM · Health endpoint truthfulness
- **Checks:** The health check reports real failures.
- **Detection (Live probe):** `/api/health` returns 200 in under 500 ms. With the local DB container paused, it must return 503, not 200.

#### PT-22 · MEDIUM · Short load smoke
- **Checks:** The app survives modest concurrency without errors or pool exhaustion.
- **Detection (Live probe):** Localhost only. A 30-second ramp to a small rate on GET routes. Reports p95 latency, error rate and DB pool errors. Deliberately not a stress test.

