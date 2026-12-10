import { parseToml } from "../../context/toml";
import type { RepoContext } from "../../context/types";
import { workflows } from "../../context/workflows";
import { defineRule } from "../helpers";
import { isDeployableApp, opsAnchor } from "./ops-helpers";

const DB_KEY =
  /^(?:DATABASE_URL|DIRECT_URL|DB_URL|POSTGRES_(?:URL|PRISMA_URL|URL_NON_POOLING)|MONGODB_URI|MONGO_URL|(?:NEXT_PUBLIC_|PUBLIC_|VITE_)?SUPABASE_URL|SUPABASE_PROJECT_(?:REF|ID))$/;
const STAGING = /\b(?:staging|stage|preprod|pre-prod|uat|qa)\b/i;
const PROD_ENV = /(?:^|\/)\.env\.(?:production|prod)(?:\.local)?$/;
const PREVIEW_ENV = /(?:^|\/)\.env\.(?:preview|staging|stage|development\.preview)(?:\.local)?$/;

/** What identifies the database: a Supabase project ref, else host + database name (never the password). */
function dbIdentity(v: string): string {
  const ref = /([a-z0-9]{20})\.supabase\.(?:co|in)|postgres\.([a-z0-9]{20})[:@]/.exec(v);
  if (ref) return `supabase:${ref[1] ?? ref[2]}`;
  if (/^[a-z0-9]{20}$/.test(v)) return `supabase:${v}`;
  const u = /^[\w+]+:\/\/(?:[^@/]*@)?([^/?#]+)(\/[^?#]*)?/.exec(v);
  return u ? `${u[1].toLowerCase()}${u[2] ?? ""}` : v;
}

type Src = { file: string; line: number; vars: Map<string, string> };

/** Production vs preview/staging database settings from env files and netlify.toml contexts. */
function envSides(ctx: RepoContext): { prod: Src[]; preview: Src[] } {
  const prod: Src[] = [];
  const preview: Src[] = [];
  for (const file of ctx.files.envFiles) {
    const side = PROD_ENV.test(file) ? prod : PREVIEW_ENV.test(file) ? preview : undefined;
    if (!side) continue;
    const vars = new Map<string, string>();
    let line = 1;
    for (const e of ctx.env)
      if (e.file === file && DB_KEY.test(e.key) && e.value && !/^\$\{?|^<|^your|changeme|example/i.test(e.value)) {
        vars.set(e.key, dbIdentity(e.value));
        line = e.line;
      }
    side.push({ file, line, vars });
  }
  if (ctx.hasFile("netlify.toml")) {
    const text = ctx.getText("netlify.toml");
    const contexts = (parseToml(text)?.context ?? {}) as Record<string, { environment?: Record<string, unknown> }>;
    for (const [name, c] of Object.entries(contexts)) {
      const side = name === "production" ? prod : /^(?:deploy-preview|branch-deploy|staging)$/.test(name) ? preview : undefined;
      if (!side || !c?.environment) continue;
      const vars = new Map<string, string>();
      for (const [k, v] of Object.entries(c.environment)) if (DB_KEY.test(k) && typeof v === "string" && v) vars.set(k, dbIdentity(v));
      const idx = text.split("\n").findIndex((l) => l.includes(`context.${name}`));
      side.push({ file: "netlify.toml", line: idx + 1 || 1, vars });
    }
  }
  return { prod, preview };
}

function hasStaging(ctx: RepoContext): boolean {
  if (ctx.files.envFiles.some((f) => /\.env\.(?:staging|stage|preprod|uat|qa)\b/.test(f))) return true;
  if (workflows(ctx).some((wf) => wf.jobs.some((j) => STAGING.test(j.environment ?? "")))) return true;
  for (const f of ctx.files.all) {
    if (/(?:^|\/)fly\.(?:staging|stage|preprod)\.toml$|(?:^|\/)(?:staging|stage)\.fly\.toml$/.test(f)) return true;
    if (
      /(?:^|\/)fly\.toml$|(?:^|\/)render\.yaml$|(?:^|\/)wrangler\.toml$/.test(f) &&
      /(?:app|name)\s*[=:]\s*["']?[\w-]*(?:staging|stage|preprod)/i.test(ctx.getText(f))
    )
      return true;
  }
  // A second Supabase project means a separate pre-production database.
  const refs = new Set(
    ctx.env
      .filter((e) => DB_KEY.test(e.key))
      .map((e) => dbIdentity(e.value))
      .filter((v) => v.startsWith("supabase:")),
  );
  return refs.size > 1;
}

export const ops14StagingEnvironment = defineRule(
  { id: "OPS-14", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "No Staging Environment, or Previews Hit Production", scope: "repo" },
  (ctx, emit) => {
    if (!isDeployableApp(ctx)) return;
    const { prod, preview } = envSides(ctx);
    for (const p of preview)
      for (const [key, id] of p.vars) {
        const match = prod.find((s) => [...s.vars.values()].includes(id));
        if (!match) continue;
        emit({
          file: p.file,
          line: p.line,
          severity: "HIGH",
          evidence: `${key} in ${p.file} points at the same database as ${match.file} (production)`,
          impact:
            "Every preview deploy (any branch, any pull request) reads and writes the production database, so a half-finished migration or a test script can corrupt or delete real customer data.",
          agentRemediationPrompt: `Create a separate preview/staging database (a Supabase branch or second project, or a Neon branch per preview) and set ${key} in ${p.file} (and the Vercel/Netlify Preview environment) to it, keeping the production value only in the Production environment.`,
        });
        return;
      }
    if (hasStaging(ctx)) return;
    emit({
      file: opsAnchor(ctx),
      line: 1,
      evidence: "no .env.staging, `environment: staging` workflow job, staging Fly app or second Supabase project",
      impact:
        "Changes are tested for the first time in production, so migrations, env-var changes and third-party webhooks are tried against real users and real data.",
      agentRemediationPrompt:
        "Add a staging environment: a separate database (Supabase branch / second project or Neon branch), a `.env.staging.example` listing its variables, and a workflow job with `environment: staging` that deploys `main` there before the production job (`needs: staging`) promotes it.",
    });
  },
);
