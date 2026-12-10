/**
 * CI and delivery-pipeline facts shared by CI-01..05 and OPS-09/13/14/17: GitHub Actions / GitLab CI
 * workflows (via the `yaml.ts` subset reader), package scripts, and pending SQL migrations.
 */
import type { RepoContext } from "./types";
import { isMap, isSeq, parseYaml, str, type YMap, type YNode } from "./yaml";

export type WfStep = { line: number; name?: string; uses?: string; run?: string; with: Record<string, string> };
export type WfJob = {
  id: string;
  line: number;
  needs: string[];
  /** The job-level `if:` condition, as written. */
  if?: string;
  environment?: string;
  /** `permissions:` as written (`write-all`, or `key: value` pairs joined). */
  permissions?: string;
  permissionsLine?: number;
  steps: WfStep[];
};
export type Workflow = {
  file: string;
  kind: "github" | "gitlab";
  /** Trigger event names (`push`, `pull_request`, `pull_request_target`, `deployment_status`…). */
  triggers: Set<string>;
  /** Branches `push` is limited to (empty = any branch). */
  pushBranches: string[];
  triggerLine: number;
  permissions?: string;
  permissionsLine?: number;
  jobs: WfJob[];
};

const WORKFLOW_FILE_RE = /^\.github\/workflows\/[^/]+\.ya?ml$|^\.gitlab-ci\.ya?ml$/;

const cache = new WeakMap<RepoContext, Workflow[]>();

/** Every GitHub Actions / GitLab CI workflow in the repo (parsed once per scan). */
export function workflows(ctx: RepoContext): Workflow[] {
  let out = cache.get(ctx);
  if (out) return out;
  out = [];
  for (const file of ctx.files.all) {
    if (!WORKFLOW_FILE_RE.test(file)) continue;
    let root: YNode | null = null;
    try {
      root = parseYaml(ctx.getText(file));
    } catch {}
    if (!isMap(root)) continue;
    out.push(file.startsWith(".github/") ? githubWorkflow(file, root.value) : gitlabWorkflow(file, root.value));
  }
  cache.set(ctx, out);
  return out;
}

const list = (n: YNode | undefined): string[] =>
  !n ? [] : isSeq(n) ? n.value.map(str).filter((s): s is string => !!s) : str(n) !== undefined ? [str(n) as string] : [];

function permissions(n: YNode | undefined): string | undefined {
  if (!n) return;
  if (isMap(n))
    return Object.entries(n.value)
      .map(([k, v]) => `${k}: ${str(v) ?? ""}`)
      .join(", ");
  return str(n);
}

function githubWorkflow(file: string, top: YMap): Workflow {
  // YAML 1.1 readers turn a bare `on` into `true`; ours keeps the key, but accept both.
  const on = top.on ?? top.true;
  const triggers = new Set<string>();
  let pushBranches: string[] = [];
  if (on && isMap(on)) {
    for (const [k, v] of Object.entries(on.value)) {
      triggers.add(k);
      if (k === "push" && isMap(v)) pushBranches = list(v.value.branches);
    }
  } else for (const t of list(on)) triggers.add(t);
  const jobs: WfJob[] = [];
  const jobsNode = top.jobs;
  if (isMap(jobsNode))
    for (const [id, j] of Object.entries(jobsNode.value)) {
      if (!isMap(j)) continue;
      const env = j.value.environment;
      const steps: WfStep[] = [];
      if (isSeq(j.value.steps))
        for (const s of j.value.steps.value) {
          if (!isMap(s)) continue;
          const w: Record<string, string> = {};
          if (isMap(s.value.with)) for (const [k, v] of Object.entries(s.value.with.value)) w[k] = str(v) ?? "";
          steps.push({ line: s.line, name: str(s.value.name), uses: str(s.value.uses), run: str(s.value.run), with: w });
        }
      // A reusable-workflow call (`jobs.x.uses:`) behaves like a one-step job.
      const uses = str(j.value.uses);
      if (uses) steps.push({ line: j.value.uses.line, uses, with: {} });
      jobs.push({
        id,
        line: j.line,
        needs: list(j.value.needs),
        if: str(j.value.if),
        environment: isMap(env) ? str(env.value.name) : str(env),
        permissions: permissions(j.value.permissions),
        permissionsLine: j.value.permissions?.line,
        steps,
      });
    }
  return {
    file,
    kind: "github",
    triggers,
    pushBranches,
    triggerLine: on?.line ?? 1,
    permissions: permissions(top.permissions),
    permissionsLine: top.permissions?.line,
    jobs,
  };
}

const GITLAB_RESERVED = new Set(["stages", "variables", "include", "default", "workflow", "image", "services", "before_script", "after_script", "cache"]);

function gitlabWorkflow(file: string, top: YMap): Workflow {
  const jobs: WfJob[] = [];
  for (const [id, j] of Object.entries(top)) {
    if (GITLAB_RESERVED.has(id) || id.startsWith(".") || !isMap(j)) continue;
    const steps: WfStep[] = [];
    for (const key of ["before_script", "script", "after_script"]) {
      const n = j.value[key];
      if (isSeq(n)) for (const s of n.value) steps.push({ line: s.line, run: str(s), with: {} });
      else if (str(n)) steps.push({ line: (n as YNode).line, run: str(n), with: {} });
    }
    const env = j.value.environment;
    jobs.push({ id, line: j.line, needs: list(j.value.needs), environment: isMap(env) ? str(env.value.name) : str(env), steps });
  }
  // GitLab runs pipelines on every push and merge request unless `rules`/`only` say otherwise.
  return { file, kind: "gitlab", triggers: new Set(["push", "merge_request"]), pushBranches: [], triggerLine: 1, jobs };
}

/** Step text for pattern matching: `uses` + `run` + `with` values. */
export const stepText = (s: WfStep) => [s.uses ?? "", s.run ?? "", ...Object.values(s.with)].join("\n");

const DEPLOY_RUN =
  /\b(?:vercel(?:\s+deploy|\s+--prod)|(?:fly|flyctl)\s+deploy|wrangler\s+(?:deploy|publish|pages\s+deploy)|netlify\s+deploy|railway\s+up|kubectl\s+(?:apply|set\s+image|rollout\s+restart)|helm\s+(?:upgrade|install)|docker\s+push|rsync\s|scp\s|ssh\s+\S+|serverless\s+deploy|sls\s+deploy|sst\s+deploy|cdk\s+deploy|terraform\s+apply|gcloud\s+run\s+deploy|aws\s+ecs\s+update-service|eb\s+deploy|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?deploy)\b/;
const DEPLOY_USES =
  /^(?:amondnet\/vercel-action|superfly\/flyctl-actions|cloudflare\/(?:wrangler-action|pages-action)|nwtgck\/actions-netlify|netlify\/actions|appleboy\/(?:ssh-action|scp-action)|easingthemes\/ssh-deploy|aws-actions\/amazon-ecs-deploy-task-definition|google-github-actions\/deploy-cloudrun|azure\/webapps-deploy|docker\/build-push-action|azure\/k8s-deploy)@/i;

/** The step ships code somewhere (platform CLI, kubectl/helm, ssh/rsync, image push, deploy action). */
export const isDeployStep = (s: WfStep) => (!!s.run && DEPLOY_RUN.test(s.run)) || (!!s.uses && DEPLOY_USES.test(s.uses));

const TEST_RUN =
  /\b(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|typecheck|type-check|check|e2e)\b|bun\s+test|vitest|jest|mocha|playwright\s+test|cypress\s+run|pytest|go\s+test|cargo\s+test|tsc\b(?![^\n]*--version)|mypy|deno\s+test)/;
const BUILD_RUN = /\b(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?build|next\s+build|vite\s+build|go\s+build|cargo\s+build|docker\s+build)\b/;

/** Runs tests or a type check (what a deploy gate needs). */
export const isTestStep = (s: WfStep) => !!s.run && TEST_RUN.test(s.run);
export const isBuildStep = (s: WfStep) => !!s.run && BUILD_RUN.test(s.run);

/** Jobs this job waits for, transitively. */
export function upstreamJobs(wf: Workflow, job: WfJob): WfJob[] {
  const out = new Map<string, WfJob>();
  const walk = (j: WfJob) => {
    for (const id of j.needs) {
      const n = wf.jobs.find((x) => x.id === id);
      if (n && !out.has(id)) {
        out.set(id, n);
        walk(n);
      }
    }
  };
  walk(job);
  return [...out.values()];
}

/** Workflow + pre-commit + hook text, for "is tool X wired in anywhere" checks. */
export function pipelineText(ctx: RepoContext): string {
  const files = ctx.files.all.filter(
    (f) =>
      WORKFLOW_FILE_RE.test(f) ||
      /^\.pre-commit-config\.ya?ml$|^\.husky\/[^/]+$|^\.?lefthook(?:-local)?\.ya?ml$|^\.circleci\/config\.ya?ml$|^bitbucket-pipelines\.yml$|^\.githooks\/[^/]+$/.test(
        f,
      ),
  );
  return files.map((f) => ctx.getText(f)).join("\n");
}

export type PkgScript = { name: string; cmd: string; file: string; line: number };

const scriptCache = new WeakMap<RepoContext, PkgScript[]>();

/** `scripts` from every non-vendored package.json (root first). */
export function packageScripts(ctx: RepoContext): PkgScript[] {
  let out = scriptCache.get(ctx);
  if (out) return out;
  out = [];
  for (const file of ctx.files.all) {
    if (!/(?:^|\/)package\.json$/.test(file) || file.includes("node_modules/")) continue;
    const text = ctx.getText(file);
    let scripts: unknown;
    try {
      scripts = JSON.parse(text).scripts;
    } catch {
      continue;
    }
    if (!scripts || typeof scripts !== "object") continue;
    const lines = text.split("\n");
    for (const [name, cmd] of Object.entries(scripts as Record<string, unknown>)) {
      if (typeof cmd !== "string") continue;
      const idx = lines.findIndex((l) => l.includes(`"${name}"`));
      out.push({ name, cmd, file, line: idx + 1 || 1 });
    }
  }
  out.sort((a, b) => a.file.split("/").length - b.file.split("/").length);
  scriptCache.set(ctx, out);
  return out;
}

/** A real `test` script (not npm's `echo "Error: no test specified"` placeholder). */
export const testScript = (ctx: RepoContext) => packageScripts(ctx).find((s) => s.name === "test" && !/no test specified/i.test(s.cmd));

export type Migration = { file: string; stamp: string; text: string };

/** Migration files grouped by their migrations directory, oldest first (by leading timestamp/number). */
function migrationSets(ctx: RepoContext): Migration[][] {
  const groups = new Map<string, Migration[]>();
  for (const file of ctx.files.sqlMigrations) {
    // prisma/migrations/<stamp>_name/migration.sql, or <dir>/<stamp>_name.sql
    const m = /^(.*\/)?migrations\/(\d{4,})[^/]*\/migration\.sql$/.exec(file) ?? /^(.*?)([^/]+)\.sql$/.exec(file);
    if (!m) continue;
    const dir = file.endsWith("/migration.sql") ? `${m[1] ?? ""}migrations/` : (m[1] ?? "");
    const stamp = /^\d{4,}/.exec(m[2])?.[0];
    if (!stamp || !/migrations?\/|drizzle\//.test(dir)) continue;
    const g = groups.get(dir) ?? [];
    g.push({ file, stamp, text: ctx.getText(file) });
    groups.set(dir, g);
  }
  return [...groups.values()].map((g) => g.sort((a, b) => Number(a.stamp) - Number(b.stamp)));
}

/**
 * Migrations the next deploy will apply: those newer than `lastApplied` (a filename or its timestamp
 * prefix, from `attest.lastAppliedMigration`), else the newest migration of each set. A set's first
 * migration (the initial schema) is never pending on its own.
 */
export function pendingMigrations(ctx: RepoContext, lastApplied?: string): Array<Migration & { earlier: Migration[] }> {
  const out: Array<Migration & { earlier: Migration[] }> = [];
  const applied = lastApplied ? (/\d{4,}/.exec(lastApplied)?.[0] ?? "") : "";
  for (const set of migrationSets(ctx)) {
    if (set.length < 2) continue;
    const from = applied ? set.findIndex((m) => Number(m.stamp) > Number(applied)) : set.length - 1;
    if (from < 0) continue;
    for (let i = Math.max(1, from); i < set.length; i++) out.push({ ...set[i], earlier: set.slice(0, i) });
  }
  return out;
}
