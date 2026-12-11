import { beforeAll, describe, expect, test } from "bun:test";
import { buildRepoContext } from "../src/context/builder";
import { sysLangUnavailable } from "../src/context/systems-lang";
import type { Finding, RepoContext } from "../src/context/types";
import { ALL_STATIC_RULES } from "../src/rules/index";
import { installAdvisoryStub } from "./advisory-stub";

const VULN = "fixtures/vulnerable-saas";
const CLEAN = "fixtures/clean-saas";
const BAAS = "fixtures/vulnerable-baas";
/** Rules whose positive cases live in the BaaS/edge sibling fixture (Convex, Firestore, Mongo, D1, Turso). */
const ON_BAAS = new Set(["BAAS-01", "BAAS-02", "BAAS-03", "EDGE-01", "EDGE-02"]);
const INFRA = "fixtures/vulnerable-infra";
const CLEAN_INFRA = "fixtures/clean-infra";
/** Rules whose positive cases live in the infra/client sibling fixture (compose, Dockerfile, Tauri, Expo); each must also be silent on its clean twin. */
const ON_INFRA = new Set(["IAC-01", "IAC-02", "SOV-01", "CLIENT-01", "CLIENT-02"]);
const FASTAPI = "fixtures/vulnerable-fastapi";
const CLEAN_FASTAPI = "fixtures/clean-fastapi";
/** Python rules: positive cases in the FastAPI sibling fixture, held silent on its clean twin too. */
const ON_PY = new Set(["PY-01", "PY-02", "PY-03", "PY-04"]);
const COMPLIANCE = "fixtures/vulnerable-compliance";
const CLEAN_COMPLIANCE = "fixtures/clean-compliance";
/** Compliance-profile rules (hipaa, fintech-pci, legal-privilege, eu-ai-act): positive cases in their own fixture, held silent on its clean twin. */
const ON_COMP = new Set(["HIPAA-01", "HIPAA-02", "HIPAA-03", "PCI-01", "PCI-02", "PCI-03", "LGL-01", "LGL-02", "LGL-03", "AIA-01"]);
/** Go/Rust rules: positives across the Go and Rust fixtures, silent on both clean twins. Skipped (not failed) without the optional ast-grep grammars. */
const ON_SYS = new Set(["SYS-01", "SYS-02", "SYS-03"]);
const HAS_SYS = !sysLangUnavailable("go") && !sysLangUnavailable("rust");
/** Route rules with Go/Rust parity (Sprint 15): their usual fixture plus the Go/Rust fixtures and clean twins (when the grammars load). */
const SYS_PARITY = new Set(["SEC-07", "SEC-08", "SEC-09", "PAY-01", "PCI-03"]);
const isSysFile = (file: string) => /\.(?:go|rs)$/.test(file);
/** Dependency rules: DEP-01/02 run online against the recorded OSV/KEV/registry stub; DEP-03 also fires on the manifest-only fixture. */
const ON_DEP = new Set(["DEP-01", "DEP-02", "DEP-03"]);
const DEP_CLEAN = ["clean-saas", "clean-fastapi", "clean-go", "clean-rust"];
const vulnRoot = (id: string) =>
  ON_BAAS.has(id)
    ? BAAS
    : ON_INFRA.has(id)
      ? INFRA
      : ON_PY.has(id)
        ? FASTAPI
        : ON_COMP.has(id)
          ? COMPLIANCE
          : ON_SYS.has(id)
            ? "fixtures/vulnerable-go + vulnerable-rust"
            : id === "DEP-03"
              ? `${VULN} + vulnerable-nolock`
              : VULN;
const cleanTwin = (id: string) =>
  ON_INFRA.has(id)
    ? CLEAN_INFRA
    : ON_PY.has(id)
      ? CLEAN_FASTAPI
      : ON_COMP.has(id)
        ? CLEAN_COMPLIANCE
        : ON_SYS.has(id)
          ? "fixtures/clean-go + clean-rust"
          : ON_DEP.has(id)
            ? "clean-fastapi + clean-go + clean-rust"
            : undefined;

/** What each rule must report on the vulnerable fixture: [file, evidence substring]. */
const EXPECT: Record<string, Array<[string, string]>> = {
  "SEC-01": [
    ["supabase/migrations/20240101000000_init.sql", "using (true)"],
    ["supabase/migrations/20240101000000_init.sql", "raw_user_meta_data"],
    ["supabase/migrations/20240101000000_init.sql", "documents"],
    ["supabase/migrations/20240101000000_init.sql", "0 policies"],
    ["prisma/schema.prisma", "users"],
  ],
  "SEC-02": [
    ["supabase/migrations/20240101000000_init.sql", "document_stats"],
    ["supabase/migrations/20240101000000_init.sql", "search_path"],
  ],
  "SEC-03": [
    ["app/api/posts/[id]/route.ts", "`post.findFirst` keyed only on a route param"],
    ["app/actions.ts", "prisma.post.delete"],
    ["app/actions.ts", "prisma.post.update"],
    ["app/api/posts/[id]/route.ts", "params.id"],
    ["app/api/chat/route.ts", "body.userId"],
  ],
  "SEC-04": [
    ["supabase/migrations/20240101000000_init.sql", "user-uploads"],
    ["supabase/migrations/20240101000000_init.sql", "Anyone can upload"],
  ],
  "SEC-05": [[".env.local", "NEXT_PUBLIC_OPENAI_API_KEY"]],
  "SEC-06": [
    [".env.local", "Stripe Live Secret Key"],
    [".env.local", "Database URL with Password"],
  ],
  "SEC-07": [
    ["app/actions.ts", "deletePost"],
    ["app/actions.ts", "updateProfile"],
    ["app/actions.ts", "renamePost(): the auth result is never checked"],
    ["app/api/posts/route.ts", "POST /api/posts"],
    ["app/api/chat/route.ts", "POST /api/chat"],
    ["handlers/orders.go", "POST /api/orders: no auth assertion"],
    ["handlers/projects.go", "PATCH /api/projects/:id: the auth check runs after the first mutation"],
    ["handlers/projects.go", "DELETE /api/projects/:id: the auth result is never checked"],
    ["src/billing.rs", "POST /notes: no auth assertion"],
  ],
  "SEC-08": [
    ["app/api/webhook/route.ts", "req.json()"],
    ["handlers/webhooks.go", "POST /webhooks/stripe: no signature verification"],
    ["src/billing.rs", "POST /webhooks/stripe: no signature verification"],
  ],
  "SEC-09": [
    ["app/api/chat/route.ts", "rate limiting"],
    ["handlers/ai.go", "POST /api/summarize → openai (missing rate limiting and input-length / max_tokens caps)"],
    ["src/ai.rs", "POST /chat → openai (missing rate limiting"],
  ],
  "SEC-10": [
    ["app/actions.ts", "data });"],
    ["app/api/posts/route.ts", "data: body"],
  ],
  "SEC-11": [
    ["app/api/proxy/route.ts", "fetch(target)"],
    ["app/api/proxy/route.ts", "redirect("],
  ],
  "SEC-12": [
    ["app/api/posts/route.ts", "$queryRawUnsafe"],
    ["app/page.tsx", "dangerouslySetInnerHTML"],
    ["components/Markdown.tsx", "dangerouslySetInnerHTML"],
  ],
  "MCP-01": [
    [".mcp.json", "GitHub Personal Access Token"],
    [".cursor/mcp.json", "headers.Authorization"],
    [".vscode/mcp.json", "args[2]"],
    [".claude/settings.json", "env.OPENAI_API_KEY"],
    [".codex/config.toml", "env.LINEAR_API_KEY"],
    [".agents/mcp_config.json", "headers.Authorization"],
    [".windsurf/mcp_config.json", "args[3]"],
  ],
  "MCP-02": [
    [".mcp.json", "server-github` isn't pinned"],
    [".mcp.json", "likely typosquat"],
    [".vscode/mcp.json", "mcp-server-fetch"],
    [".codex/config.toml", "linear-mcp-server"],
    [".windsurf/mcp_config.json", "brave-search-mcp"],
  ],
  "VEC-01": [["app/api/rag/route.ts", 'qdrant.search("documents"']],
  "VEC-02": [
    ["lib/vector.ts", "new QdrantClient"],
    ["docker-compose.yml", '"6333:6333"'],
  ],
  "VEC-03": [["app/api/ingest/route.ts", "`email`"]],
  "CACHE-01": [["app/api/rag/route.ts", '"rag_last_results"']],
  "CACHE-02": [["app/api/rag/route.ts", "Date.now()"]],
  "PRIV-01": [["app/api/chat/route.ts", 'console.log("chat request", body)']],
  "PRIV-02": [
    ["supabase/migrations/20240101000000_init.sql", "documents.owner_id"],
    ["prisma/schema.prisma", "Post.authorId"],
    ["prisma/schema.prisma", "no account-deletion"],
  ],
  "PRIV-03": [
    ["supabase/migrations/20240101000000_init.sql", "integrations.access_token"],
    ["supabase/migrations/20240101000000_init.sql", "integrations.refresh_token"],
  ],
  "PRIV-04": [["app/layout.tsx", "posthog.init"]],
  "PRIV-05": [["app/api/chat/route.ts", "chat.completions.create"]],
  "PRIV-06": [["supabase/migrations/20240101000000_init.sql", "user-scoped PII tables"]],
  "PRIV-07": [
    ["next.config.js", "Strict-Transport-Security"],
    ["server.ts", "origin: true"],
  ],
  "LEG-01": [["package.json", "axois"]],
  "LEG-02": [["package.json", "ffmpeg-static"]],
  "LEG-03": [
    ["prisma/schema.prisma", "accepted_terms_at"],
    ["app/signup.tsx", "pre-checked"],
  ],
  "LEG-04": [
    ["legal/privacy-policy.md", "OpenAI"],
    ["legal/privacy-policy.md", "PostHog"],
    ["legal/privacy-policy.md", "Supabase"],
    ["legal/privacy-policy.md", "Resend"],
  ],
  "LEG-05": [
    ["app/layout.tsx", "/privacy"],
    ["app/layout.tsx", "/terms"],
    ["legal/privacy-policy.md", "[COMPANY NAME]"],
  ],
  "LEG-06": [["package.json", "eula.md"]],
  "FIN-01": [["app/page.tsx", "useEffect"]],
  "FIN-02": [["app/api/chat/route.ts", "streamText"]],
  "FIN-03": [["app/api/posts/route.ts", "findMany"]],
  "PAY-01": [
    ["app/api/webhook/route.ts", "increment"],
    ["handlers/webhooks.go", "UPDATE accounts SET plan = 'pro', credits"],
    ["src/billing.rs", "UPDATE accounts SET plan = 'pro'"],
  ],
  "PAY-02": [["app/api/credits/route.ts", "user.credits - 1"]],
  "PAY-04": [["app/api/checkout/route.ts", "unit_amount"]],
  "PAY-03": [["app/api/webhook/route.ts", "customer.subscription.deleted"]],
  "OPS-01": [["app/actions.ts", "no GET /api/health"]],
  "OPS-02": [[".env.local", ":5432"]],
  "OPS-03": [["app/api/posts/route.ts", "catch (e)"]],
  "OPS-04": [
    [".env.example", "OPENAI_API_KEY"],
    [".env.example", "no boot-time schema"],
  ],
  "A11Y-01": [
    ["app/page.tsx", "<div onClick"],
    ["app/page.tsx", "<img"],
    ["app/page.tsx", "<input"],
    ["app/page.tsx", "<video autoplay>"],
    ["app/page.tsx", "positive tabIndex"],
    ["app/globals.css", "no :focus-visible"],
  ],
  "SEO-01": [
    ["app/layout.tsx", "robots.txt"],
    ["app/layout.tsx", "apple-touch-icon"],
  ],
  "SEO-02": [["app/layout.tsx", "no application/ld+json"]],
  "SEO-03": [["app/layout.tsx", 'content="noindex"']],
  "FIN-09": [
    ["app/page.tsx", '<img src="/hero.png"'],
    ["public/hero.png", "2.0 MB PNG"],
  ],
  "FIN-10": [
    ["app/pricing/page.tsx", 'cache: "no-store"'],
    ["app/pricing/page.tsx", "force-dynamic"],
    ["app/api/posts/route.ts", "public, no Cache-Control"],
  ],
  "LEG-07": [["legal/privacy-policy.md", "never says how long data is kept"]],
  "LEG-08": [["legal/privacy-policy.md", "response timeframe"]],
  "LEG-09": [
    ["gantry.config.json", "Stripe, Inc."],
    ["gantry.config.json", "attest.dpas.openai"],
  ],
  "LEG-10": [
    ["package.json", "axois@^1.7.0: no license declared"],
    ["package.json", "public Docker image"],
  ],
  "LEG-11": [["app/layout.tsx", "PostHog is not listed"]],
  "LEG-12": [["legal/privacy-policy.md", "encrypted at rest"]],
  "OPS-06": [
    ["package.json", "no Sentry"],
    ["app/api/chat/route.ts", "console logging only"],
  ],
  "OPS-07": [["gantry.config.json", "attest.uptime: no dated answer"]],
  "OPS-08": [["package.json", "no @vercel/speed-insights"]],
  "OPS-10": [
    ["app/api/proxy/route.ts", "fetch() with no AbortSignal"],
    ["lib/openai.ts", "OpenAI client with no timeout"],
    ["app/api/webhook/route.ts", "Stripe client with no timeout"],
  ],
  "OPS-11": [
    ["infra/main.tf", "backup_retention_period = 0"],
    ["infra/main.tf", "skip_final_snapshot = true"],
  ],
  "OPS-12": [["gantry.config.json", "attest.lastRestoreDrill"]],
  "OPS-15": [
    ["vercel.json", "no RUNBOOK.md"],
    ["vercel.json", "no SECURITY.md"],
  ],
  "OPS-16": [["vercel.json", "no stated RTO or RPO"]],
  "OPS-18": [["app/layout.tsx", "app/not-found.tsx, app/error.tsx, app/global-error.tsx, app/loading.tsx"]],
  "IAC-04": [["infra/main.tf", "storage_encrypted = false"]],
  "FIN-08": [
    ["gantry.config.json", "attest.budgets.openai"],
    ["gantry.config.json", "attest.budgets.aws"],
  ],
  "CI-01": [[".github/workflows/deploy.yml", "no gitleaks, trufflehog"]],
  "CI-02": [[".github/workflows/deploy.yml", "job `deploy` deploys on push"]],
  "CI-03": [["package.json", "no test runner script"]],
  "CI-04": [["vercel.json", "no workflow step after deploy"]],
  "CI-05": [
    [".github/workflows/deploy.yml", "permissions: write-all"],
    [".github/workflows/deploy.yml", "pull_request_target checks out the pull request head"],
    [".github/workflows/deploy.yml", "github.event.pull_request.title"],
    [".github/workflows/deploy.yml", "amondnet/vercel-action@v25 (pinned to a tag"],
  ],
  "OPS-09": [
    ["package.json", "prisma db push && next build"],
    ["supabase/migrations/20261020000000_drop_legacy_plan.sql", "DROP COLUMN"],
  ],
  "OPS-13": [[".github/workflows/deploy.yml", "only pushed as `ghcr.io/vibe-saas/worker:latest`"]],
  "OPS-14": [[".env.preview", "same database as .env.production"]],
  "OPS-17": [["app/api/assistant/route.ts", "no k6, Artillery, Locust"]],
  "BAAS-01": [
    ["convex/notes.ts", "export const list = query"],
    ["convex/notes.ts", "export const remove = mutation"],
    ["convex/notes.ts", "stripeWebhook"],
  ],
  "BAAS-02": [
    ["firestore.rules", "{document=**}"],
    ["firestore.rules", "profiles/{uid}"],
  ],
  "IAC-01": [
    ["docker-compose.yml", "postgres:16-alpine"],
    ["docker-compose.yml", "6379:6379"],
    ["docker-compose.yml", "published: 27017"],
  ],
  "IAC-02": [
    ["Dockerfile", "no USER instruction"],
    ["docker-compose.yml", "docker.sock"],
  ],
  "SOV-01": [
    ["package.json", "next@"],
    ["package.json", "chromadb@"],
    ["package.json", "posthog-js@"],
    [".env", "LANGCHAIN_TRACING_V2=true"],
    ["app/layout.tsx", "next/font/google"],
    ["app/layout.tsx", "fonts.googleapis.com"],
    ["public/widget.html", "cdn.jsdelivr.net"],
  ],
  "CLIENT-01": [
    ["src-tauri/tauri.conf.json", '"all": true'],
    ["src-tauri/tauri.conf.json", "$HOME/**"],
    ["src-tauri/tauri.conf.json", '"args": true'],
    ["src-tauri/capabilities/default.json", "https://*.example.com"],
    ["src-tauri/capabilities/default.json", "fs:allow-home-read-recursive"],
    ["src-tauri/capabilities/default.json", '"cmd": "sh"'],
  ],
  "CLIENT-02": [
    ["mobile/lib/auth.ts", 'setItem("access_token"'],
    ["mobile/lib/auth.ts", "storage: AsyncStorage"],
  ],
  "BAAS-03": [
    ["server/routes.js", "req.body.password"],
    ["server/routes.js", "Note.find(filter)"],
  ],
  "EDGE-01": [["lib/replica.ts", "createClient"]],
  "EDGE-02": [["worker/src/index.ts", 'WHERE id = ?")']],
  "PY-01": [
    ["app/ml.py", "torch.load(path)"],
    ["app/ml.py", "Loader=yaml.Loader"],
    ["app/ml.py", "pickle.loads(raw)"],
    ["app/ml.py", "weights_only=False"],
  ],
  "PY-02": [
    ["app/main.py", "requests.get("],
    ["app/main.py", "time.sleep(1)"],
    ["app/main.py", "client.chat.completions.create"],
    ["app/main.py", "db.query(Order)"],
  ],
  "PY-03": [
    ["app/agent.py", "PythonREPLTool()"],
    ["app/agent.py", "allow_dangerous_code=True"],
  ],
  "PY-04": [
    ["app/chat.py", "tags=[]"],
    ["app/chat.py", "ConversationBufferMemory()"],
    ["app/chat.py", "chat_histories = {}"],
  ],
  "HIPAA-01": [
    ["package.json", "@sendgrid/mail"],
    ["package.json", "mixpanel"],
  ],
  "HIPAA-02": [["prisma/schema.prisma", "Patient (diagnosis, medications)"]],
  "HIPAA-03": [["auth.ts", "maxAge: 30 * 24 * 60 * 60"]],
  "PCI-01": [["prisma/schema.prisma", "LedgerEntry.amount: Float"]],
  "PCI-02": [
    ["app/api/ledger/[id]/route.ts", "prisma.ledgerEntry.update"],
    ["app/api/ledger/[id]/route.ts", "prisma.ledgerEntry.delete"],
  ],
  "PCI-03": [
    ["app/api/transfers/route.ts", "export async function POST"],
    ["handlers/transfers.go", "POST /api/transfers → `transfers` table"],
    ["handlers/orders.go", "POST /api/orders → `orders` table"],
    ["src/billing.rs", "POST /payouts → `payouts` table"],
  ],
  "LGL-01": [["lib/rag.ts", "index.query"]],
  "LGL-02": [
    ["prisma/schema.prisma", "Document.matterId → Matter ON DELETE CASCADE (and Document.legalHold exists)"],
    ["prisma/schema.prisma", "Correspondence has no legal-hold flag"],
  ],
  "LGL-03": [["package.json", "@ai-sdk/deepseek"]],
  "AIA-01": [["package.json", "AI_INVENTORY.md not found"]],
  "DEP-01": [
    ["package.json", "jquery@3.4.1 (package-lock.json:"],
    ["package.json", "imported at components/Tooltip.tsx:2 · GHSA-jpcq-cgw6-v4j6 / CVE-2020-11023 (CISA KEV"],
    ["package.json", "lodash@4.17.20"],
  ],
  "DEP-02": [["package-lock.json", "dayjs@1.11.13 (package-lock.json) · published 2 days ago"]],
  "DEP-03": [
    ["package-lock.json", "deasync@0.1.29 runs an install script"],
    ["package.json", "package-lock.json has no entry for axois"],
    ["package.json", '"dayjs": "latest"'],
    ["package.json", "no package-lock.json, bun.lock, pnpm-lock.yaml or yarn.lock is committed"],
    ["package.json", '"left-pad": "*"'],
    ["package.json", '"internal-ui": "github:acme-labs/internal-ui"'],
  ],
  "SYS-01": [
    ["handlers/orders.go", "go sendReceipt("],
    ["handlers/orders.go", "go push(id)"],
    ["src/main.rs", "tokio::spawn("],
    ["src/legacy.rs", "actix_rt::spawn("],
  ],
  "SYS-02": [
    ["src/main.rs", "id.parse().unwrap()"],
    ["src/main.rs", '.expect("name is required")'],
    ["src/main.rs", 'headers.get("x-token").unwrap()'],
    ["src/legacy.rs", 'req.match_info().get("n").unwrap()'],
  ],
  "SYS-03": [
    ["handlers/orders.go", "context.Background()"],
    ["internal/admin.go", "context.TODO()"],
  ],
  "SEC-13": [
    ["app/api/admin/users/route.ts", "PATCH /api/admin/users: session via the `session` cookie"],
    ["app/api/upload/route.ts", "POST /api/upload"],
  ],
  "SEC-14": [
    ["app/api/posts/route.ts", "`body` reaches a database write"],
    ["app/api/admin/users/route.ts", "`userId` reaches a database write"],
    ["app/api/proxy/route.ts", "`target` reaches an outbound request"],
  ],
  "SEC-15": [
    ["app/api/auth/login/route.ts", "POST /api/auth/login: no rate limit"],
    ["app/api/auth/reset/route.ts", "POST /api/auth/reset: no rate limit"],
  ],
  "SEC-16": [["app/api/upload/route.ts", "the storage path is built from the client filename"]],
  "SEC-17": [
    ["app/api/admin/users/route.ts", "GET /api/admin/users is an admin route"],
    ["app/api/admin/users/route.ts", "writes the `role` column"],
  ],
  "SEC-18": [
    ["app/api/documents/route.ts", "reads `documents` (owned via owner_id)"],
    ["app/api/posts/route.ts", "reads `Post` (owned via authorId)"],
  ],
  "SEC-19": [["app/api/auth/login/route.ts", "`session` cookie set without httpOnly, secure, sameSite"]],
  "SEC-20": [
    ["app/api/auth/reset/route.ts", "non-cryptographic source"],
    ["app/api/auth/reset/route.ts", "token stored with no expiry"],
    ["app/api/auth/reset/route.ts", "different response for an unknown email"],
  ],
  "SEC-21": [["supabase/config.toml", "enable_confirmations = false"]],
  "SEC-22": [
    ["lib/pg.ts", "TLS certificate verification disabled"],
    [".env.local", "DATABASE_URL=postgresql://postgres:****@db.abcdefghijklmnop.supabase.co:5432/postgres (no sslmode)"],
  ],
  "SEC-23": [["app/api/admin/users/route.ts", "findMany"]],
  "SEC-24": [["lib/jwt.ts", "jwt.verify"]],
  "SEC-25": [["lib/passwords.ts", "createHash"]],
  "SEC-26": [["lib/verify.ts", "==="]],
  "SEC-27": [["app/api/auth/reset/route.ts", "weak PRNG"]],
  "SEC-28": [["lib/crypto.ts", "ECB"]],
  "SEC-29": [["lib/authorize.ts", "default"]],
  "CLIENT-03": [["components/Embed.tsx", "origin"]],
  "SEC-30": [["lib/reset-link.ts", "Host header"]],
  "CLIENT-04": [["components/HashView.tsx", "sink"]],
  "CLIENT-05": [["lib/session-store.ts", "web storage"]],
  "IAC-03": [["infra/main.tf", "on Resource"]],
  "SEC-31": [["lib/export-csv.ts", "formula neutralisation"]],
  "SEC-32": [["lib/parse-xml.ts", "external entities"]],
  "OPS-05": [["app/api/admin/users/route.ts", "changes `role` with no audit write"]],
  "FIN-04": [["app/api/upload/route.ts", "upload accepted with no size cap"]],
  "AI-01": [
    ["app/api/assistant/route.ts", "model output `url` used as a request URL"],
    ["app/assistant/page.tsx", "model output `completion` rendered as raw HTML"],
  ],
  "AI-02": [["app/api/assistant/route.ts", "POST /api/assistant: no moderation"]],
  "AI-03": [["app/api/assistant/route.ts", "`process.env.INTERNAL_API` interpolated"]],
  "AI-04": [["app/api/assistant/route.ts", "holds write tools: sendEmail"]],
  "AI-05": [["app/api/chat/route.ts", "no try/catch, onError or fallback model"]],
  "AI-06": [["app/api/assistant/route.ts", "messages `messages` from the request body"]],
  "AI-07": [["app/api/chat/route.ts", "model `gpt-4o` is a moving alias"]],
  "AI-08": [["app/api/assistant/route.ts", "no promptfoo / Braintrust"]],
  "FIN-05": [
    ["app/api/chat/route.ts", "no max_tokens"],
    ["app/api/assistant/route.ts", "no max_tokens"],
  ],
  "FIN-06": [["app/api/assistant/route.ts", "usage not stored per user"]],
  "FIN-07": [["app/api/assistant/route.ts", "no credit/quota/plan-limit read"]],
};

let vuln: RepoContext;
let clean: RepoContext;
let baas: RepoContext;
let infra: RepoContext;
let cleanInfra: RepoContext;
let fastapi: RepoContext;
let cleanFastapi: RepoContext;
let compliance: RepoContext;
let cleanCompliance: RepoContext;
let sysCtx: Record<"goV" | "rsV" | "goC" | "rsC", RepoContext> | undefined;
const vulnOut = new Map<string, Finding[]>();
const cleanOut = new Map<string, Finding[]>();

beforeAll(async () => {
  vuln = await buildRepoContext(VULN, { config: { offline: true } });
  clean = await buildRepoContext(CLEAN, { config: { offline: true } });
  baas = await buildRepoContext(BAAS, { config: { offline: true } });
  infra = await buildRepoContext(INFRA, { config: { offline: true } });
  cleanInfra = await buildRepoContext(CLEAN_INFRA, { config: { offline: true } });
  fastapi = await buildRepoContext(FASTAPI, { config: { offline: true } });
  cleanFastapi = await buildRepoContext(CLEAN_FASTAPI, { config: { offline: true } });
  compliance = await buildRepoContext(COMPLIANCE, { config: { offline: true } });
  cleanCompliance = await buildRepoContext(CLEAN_COMPLIANCE, { config: { offline: true } });
  if (HAS_SYS) {
    const [goV, rsV, goC, rsC] = await Promise.all(
      ["vulnerable-go", "vulnerable-rust", "clean-go", "clean-rust"].map((f) => buildRepoContext(`fixtures/${f}`, { config: { offline: true } })),
    );
    sysCtx = { goV, rsV, goC, rsC };
    for (const r of ALL_STATIC_RULES.filter((r) => ON_SYS.has(r.id))) {
      vulnOut.set(r.id, [...(await r.run(goV)), ...(await r.run(rsV))]);
      cleanOut.set(r.id, [...(await r.run(clean)), ...(await r.run(goC)), ...(await r.run(rsC))]);
    }
  }
  const vulnCtx = (id: string) => (ON_BAAS.has(id) ? baas : ON_INFRA.has(id) ? infra : ON_PY.has(id) ? fastapi : ON_COMP.has(id) ? compliance : vuln);
  const rest = ALL_STATIC_RULES.filter((r) => !ON_SYS.has(r.id) && !ON_DEP.has(r.id));
  const stub = installAdvisoryStub({ ages: { "dayjs@1.11.13": 2 } });
  try {
    const online = (f: string) => buildRepoContext(`fixtures/${f}`, { config: { offline: false } });
    const [v, nolock, ...cleans] = await Promise.all(["vulnerable-saas", "vulnerable-nolock", ...DEP_CLEAN].map(online));
    for (const r of ALL_STATIC_RULES.filter((r) => ON_DEP.has(r.id))) {
      vulnOut.set(r.id, [...(await r.run(v)), ...(r.id === "DEP-03" ? await r.run(nolock) : [])]);
      cleanOut.set(r.id, (await Promise.all(cleans.map((c) => r.run(c)))).flat());
    }
  } finally {
    stub.restore();
  }
  await Promise.all(rest.map(async (r) => vulnOut.set(r.id, await r.run(vulnCtx(r.id)))));
  // Profile-only rules (SOV-01) never run on clean-saas without their profile, so they're held to the clean twin instead.
  await Promise.all(rest.map(async (r) => cleanOut.set(r.id, r.profiles ? [] : await r.run(clean))));
  await Promise.all([...ON_INFRA].map(async (id) => cleanOut.get(id)!.push(...(await ALL_STATIC_RULES.find((r) => r.id === id)!.run(cleanInfra)))));
  await Promise.all([...ON_PY].map(async (id) => cleanOut.get(id)!.push(...(await ALL_STATIC_RULES.find((r) => r.id === id)!.run(cleanFastapi)))));
  await Promise.all([...ON_COMP].map(async (id) => cleanOut.get(id)!.push(...(await ALL_STATIC_RULES.find((r) => r.id === id)!.run(cleanCompliance)))));
  if (sysCtx)
    for (const r of ALL_STATIC_RULES.filter((r) => SYS_PARITY.has(r.id))) {
      vulnOut.get(r.id)!.push(...(await r.run(sysCtx.goV)), ...(await r.run(sysCtx.rsV)));
      cleanOut.get(r.id)!.push(...(await r.run(sysCtx.goC)), ...(await r.run(sysCtx.rsC)));
    }
});

test("registry has 142 unique rules covering every expectation", () => {
  const ids = ALL_STATIC_RULES.map((r) => r.id);
  expect(ids.length).toBe(142);
  expect(new Set(ids).size).toBe(142);
  expect(Object.keys(EXPECT).sort()).toEqual([...ids].sort());
});

for (const rule of ALL_STATIC_RULES) {
  describe.skipIf(ON_SYS.has(rule.id) && !HAS_SYS)(rule.id, () => {
    const sysLabel = SYS_PARITY.has(rule.id) && HAS_SYS ? " + Go/Rust fixtures" : "";
    test(`fires on ${vulnRoot(rule.id)}${sysLabel}`, () => {
      const fs = vulnOut.get(rule.id)!;
      for (const [file, needle] of EXPECT[rule.id].filter(([file]) => HAS_SYS || !isSysFile(file))) {
        const hit = fs.find((f) => f.file === file && (f.evidence.includes(needle) || f.impact.includes(needle)));
        expect(
          hit,
          `${rule.id} should report ${file} containing "${needle}"; got:\n${fs.map((f) => `${f.file}:${f.line} ${f.evidence}`).join("\n")}`,
        ).toBeDefined();
      }
      for (const f of fs) {
        expect(f.ruleId).toBe(rule.id);
        expect(f.pillar).toBe(rule.pillar);
        expect(f.evidence.length).toBeGreaterThan(0);
        expect(f.impact.length).toBeGreaterThan(20);
        expect(f.agentRemediationPrompt.length).toBeGreaterThan(20);
        expect(f.line).toBeGreaterThanOrEqual(1);
        expect(f.blocking).toBe(f.severity === "CRITICAL");
      }
    });
    test(`is silent on ${[CLEAN, cleanTwin(rule.id)].filter(Boolean).join(" + ")}${sysLabel && " + clean-go + clean-rust"}`, () => {
      const fs = cleanOut.get(rule.id)!;
      expect(fs.map((f) => `${f.file}:${f.line} ${f.evidence}`)).toEqual([]);
    });
  });
}

test("secrets are never echoed in full", () => {
  for (const f of [...vulnOut.get("SEC-05")!, ...vulnOut.get("SEC-06")!, ...vulnOut.get("OPS-02")!]) {
    expect(f.evidence).not.toMatch(/sk_live_[0-9a-zA-Z]{20,}|sk-proj-[A-Za-z0-9_-]{40,}|whsec_[0-9a-zA-Z]{24,}/);
    expect(f.evidence).not.toMatch(/postgres(?:ql)?:\/\/[^:]+:(?!\*\*\*\*)[^@]+@/);
  }
});
