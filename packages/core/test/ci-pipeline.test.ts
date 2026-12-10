import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildRepoContext } from "../src/context/builder";
import type { RuleDefinition } from "../src/context/types";
import { pendingMigrations, workflows } from "../src/context/workflows";
import { ci01SecretScanning } from "../src/rules/ci/ci-01-secret-scanning";
import { ci02CiGate } from "../src/rules/ci/ci-02-ci-gate";
import { ci03CriticalPathTests } from "../src/rules/ci/ci-03-critical-path-tests";
import { ci04SmokeTest } from "../src/rules/ci/ci-04-smoke-test";
import { ci05UnsafeWorkflow } from "../src/rules/ci/ci-05-unsafe-workflow";
import { ops09UnsafeMigrations } from "../src/rules/finops-ops/ops-09-unsafe-migrations";
import { ops13RollbackPath } from "../src/rules/finops-ops/ops-13-rollback-path";
import { ops14StagingEnvironment } from "../src/rules/finops-ops/ops-14-staging-environment";
import { ops17LoadTest } from "../src/rules/finops-ops/ops-17-load-test";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const PKG = JSON.stringify({ scripts: { build: "next build" }, dependencies: { next: "15.1.0", openai: "4.70.0" } });
function repo(files: Record<string, string>, base: Record<string, string> = { "package.json": PKG, "vercel.json": "{}" }): string {
  const d = mkdtempSync(join(tmpdir(), "gantry-ci-"));
  dirs.push(d);
  for (const [rel, text] of Object.entries({ ...base, ...files })) {
    mkdirSync(dirname(join(d, rel)), { recursive: true });
    writeFileSync(join(d, rel), text);
  }
  return d;
}
const ctxOf = (files: Record<string, string>, base?: Record<string, string>) => buildRepoContext(repo(files, base), { config: { offline: true } });
const run = async (rule: RuleDefinition, files: Record<string, string>, base?: Record<string, string>) => rule.run(await ctxOf(files, base));

const GATED = `on:
  push:
    branches: [main]
  pull_request:
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: npm ci && npm test
  deploy:
    needs: test
    runs-on: ubuntu-latest
    steps:
      - run: npx vercel deploy --prod
`;

describe("workflow reader", () => {
  test("parses GitHub triggers, needs, environment and steps; GitLab jobs", async () => {
    const ctx = await ctxOf({
      ".github/workflows/ci.yml": GATED.replace("    needs: test\n", "    needs: test\n    environment:\n      name: production\n"),
      ".gitlab-ci.yml": "stages: [test]\nunit:\n  stage: test\n  script:\n    - npm test\n",
    });
    const [gh, gl] = workflows(ctx).sort((a, b) => a.file.localeCompare(b.file));
    expect([...gh.triggers].sort()).toEqual(["pull_request", "push"]);
    expect(gh.pushBranches).toEqual(["main"]);
    const deploy = gh.jobs.find((j) => j.id === "deploy")!;
    expect(deploy).toMatchObject({ needs: ["test"], environment: "production" });
    expect(deploy.steps[0].run).toBe("npx vercel deploy --prod");
    expect(gl.jobs.map((j) => j.id)).toEqual(["unit"]);
    expect(gl.jobs[0].steps[0].run).toBe("npm test");
  });
  test("pending migrations: newest by default, everything after attest.lastAppliedMigration otherwise", async () => {
    const ctx = await ctxOf({
      "supabase/migrations/20240101000000_init.sql": "create table t (id int);",
      "supabase/migrations/20240201000000_a.sql": "alter table t add column a int;",
      "supabase/migrations/20240301000000_b.sql": "alter table t add column b int;",
    });
    expect(pendingMigrations(ctx).map((m) => m.stamp)).toEqual(["20240301000000"]);
    expect(pendingMigrations(ctx, "20240101000000_init.sql").map((m) => m.stamp)).toEqual(["20240201000000", "20240301000000"]);
    expect(pendingMigrations(ctx, "20240301000000")).toEqual([]);
  });
});

describe("CI-01", () => {
  test("a pre-commit gitleaks hook or attested push protection passes", async () => {
    expect(await run(ci01SecretScanning, { ".pre-commit-config.yaml": "repos:\n  - repo: https://github.com/gitleaks/gitleaks\n" })).toEqual([]);
    const attested = JSON.stringify({ attest: { pushProtection: { value: true, date: "2026-10-01" } } });
    expect(await run(ci01SecretScanning, { "gantry.config.json": attested })).toEqual([]);
    expect((await run(ci01SecretScanning, {})).length).toBe(1);
  });
});

describe("CI-02", () => {
  test("MEDIUM with a deploy target and no CI; silent when a test job gates the deploy", async () => {
    const [f] = await run(ci02CiGate, {}, { "package.json": PKG, "fly.toml": 'app = "x"' });
    expect(f).toMatchObject({ file: "fly.toml", severity: "MEDIUM" });
    expect(await run(ci02CiGate, { ".github/workflows/ci.yml": GATED })).toEqual([]);
  });
  test("HIGH when a push deploy has no test before it", async () => {
    const fs = await run(ci02CiGate, { ".github/workflows/ci.yml": GATED.replace("    needs: test\n", "") });
    expect(fs.map((f) => f.severity)).toEqual(["HIGH"]);
  });
});

describe("CI-03", () => {
  test("with a runner, flags each critical route no test touches", async () => {
    const base = {
      "package.json": JSON.stringify({ scripts: { test: "vitest run" }, dependencies: { next: "15.1.0", stripe: "17.0.0" } }),
      "app/api/webhook/route.ts": 'import Stripe from "stripe";\nexport async function POST(req: Request) { return new Response("ok"); }\n',
      "app/api/auth/login/route.ts": "export async function POST(req: Request) { return new Response(null, { status: 401 }); }\n",
    };
    const fs = await run(ci03CriticalPathTests, { "tests/webhook.test.ts": 'import { POST } from "../app/api/webhook/route";\n' }, base);
    expect(fs.map((f) => f.file)).toEqual(["app/api/auth/login/route.ts"]);
    expect(await run(ci03CriticalPathTests, { "tests/all.test.ts": 'import "../app/api/webhook/route";\nfetch("/api/auth/login");\n' }, base)).toEqual([]);
  });
});

describe("CI-04", () => {
  test("a deployment_status smoke workflow or a Playwright config passes", async () => {
    const wf = "on: deployment_status\njobs:\n  smoke:\n    runs-on: ubuntu-latest\n    steps:\n      - run: curl -f $URL/api/health\n";
    expect(await run(ci04SmokeTest, { ".github/workflows/smoke.yml": wf })).toEqual([]);
    expect(await run(ci04SmokeTest, { "playwright.config.ts": "export default {};" })).toEqual([]);
  });
});

describe("CI-05", () => {
  test("SHA-pinned and first-party actions pass; push-only injection is HIGH", async () => {
    const wf = `on: push
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: gitleaks/gitleaks-action@ff98106e4c7b2bc287b24eaf42907196329070c7
      - run: echo "\${{ github.event.head_commit.message }}"
`;
    const fs = await run(ci05UnsafeWorkflow, { ".github/workflows/a.yml": wf });
    expect(fs.map((f) => [f.severity, f.evidence])).toEqual([["HIGH", "run: interpolates `${{ github.event.head_commit.message }}`"]]);
  });
});

describe("OPS-09", () => {
  test("TypeORM synchronize and ADD COLUMN NOT NULL with no default on an existing table", async () => {
    const fs = await run(ops09UnsafeMigrations, {
      "src/db.ts": 'import { DataSource } from "typeorm";\nexport const db = new DataSource({ type: "postgres", synchronize: true });\n',
      "migrations/0001_init.sql": "create table users (id int primary key);",
      "migrations/0002_plan.sql": "alter table users add column plan text not null;",
    });
    expect(fs.map((f) => f.file).sort()).toEqual(["migrations/0002_plan.sql", "src/db.ts"]);
    const ok = await run(ops09UnsafeMigrations, {
      "migrations/0001_init.sql": "create table users (id int primary key);",
      "migrations/0002_plan.sql": "alter table users add column plan text not null default 'free';\ncreate table t2 (id int);",
    });
    expect(ok).toEqual([]);
  });
});

describe("OPS-13", () => {
  test("platform deploys pass; custom deploys need versioned tags and a rollback", async () => {
    expect(await run(ops13RollbackPath, { ".github/workflows/ci.yml": GATED })).toEqual([]);
    const custom = (tag: string, extra = "") =>
      `on: push\njobs:\n  d:\n    runs-on: ubuntu-latest\n    steps:\n      - run: docker push ghcr.io/acme/app:${tag}\n      - run: kubectl set image deployment/app app=ghcr.io/acme/app:${tag}\n${extra}`;
    expect((await run(ops13RollbackPath, { ".github/workflows/d.yml": custom("latest") })).length).toBe(1);
    const fine = custom("${{ github.sha }}", "      - if: failure()\n        run: kubectl rollout undo deployment/app\n");
    expect(await run(ops13RollbackPath, { ".github/workflows/d.yml": fine })).toEqual([]);
  });
});

describe("OPS-14", () => {
  test("netlify preview sharing the production database is HIGH; a staging job passes", async () => {
    const toml = `[context.production.environment]\nDATABASE_URL = "postgres://u:p@db.prod:5432/app"\n[context.deploy-preview.environment]\nDATABASE_URL = "postgres://u:other@db.prod:5432/app"\n`;
    const [f] = await run(ops14StagingEnvironment, { "netlify.toml": toml });
    expect(f).toMatchObject({ file: "netlify.toml", severity: "HIGH" });
    expect(f.evidence).not.toContain("u:p");
    const staging = GATED.replace("  deploy:\n", "  deploy:\n    environment: staging\n");
    expect(await run(ops14StagingEnvironment, { ".github/workflows/ci.yml": staging })).toEqual([]);
  });
});

describe("OPS-17", () => {
  test("a k6 script or dependency passes", async () => {
    const route = { "app/api/chat/route.ts": 'import OpenAI from "openai";\nexport async function POST(req: Request) { return new Response("x"); }\n' };
    expect((await run(ops17LoadTest, route)).length).toBe(1);
    expect(await run(ops17LoadTest, { ...route, "load/chat.k6.js": 'import http from "k6/http";' })).toEqual([]);
  });
});
