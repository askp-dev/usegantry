import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildRepoContext } from "../src/context/builder";
import { parseHcl } from "../src/context/iac";
import type { RuleDefinition } from "../src/context/types";
import { readAttestation } from "../src/rules/attest-helpers";
import { fin08ProviderBudgets } from "../src/rules/finops-ops/fin-08-provider-budgets";
import { ops10OutboundTimeouts } from "../src/rules/finops-ops/ops-10-outbound-timeouts";
import { ops11DatabaseBackups } from "../src/rules/finops-ops/ops-11-database-backups";
import { ops12RestoreDrill } from "../src/rules/finops-ops/ops-12-restore-drill";
import { ops16DrTargets } from "../src/rules/finops-ops/ops-16-dr-targets";
import { ops18ErrorStates } from "../src/rules/finops-ops/ops-18-error-states";
import { scheduleHours } from "../src/rules/finops-ops/ops-helpers";
import { iac04EncryptionAtRest } from "../src/rules/infra/iac-04-encryption-at-rest";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const PKG = JSON.stringify({ dependencies: { next: "15.1.0", pg: "8.13.0", openai: "4.70.0", axios: "1.7.0" } });
function repo(files: Record<string, string>): string {
  const d = mkdtempSync(join(tmpdir(), "gantry-ops-"));
  dirs.push(d);
  for (const [rel, text] of Object.entries({ "package.json": PKG, "vercel.json": "{}", ...files })) {
    mkdirSync(dirname(join(d, rel)), { recursive: true });
    writeFileSync(join(d, rel), text);
  }
  return d;
}
const ctxOf = async (files: Record<string, string>) => buildRepoContext(repo(files), { config: { offline: true } });
const run = async (rule: RuleDefinition, files: Record<string, string>) => rule.run(await ctxOf(files));
const attest = (attest: object) => ({ "gantry.config.json": JSON.stringify({ attest }) });

describe("attestation", () => {
  test("missing, ok, stale (MEDIUM), negative and undated answers", async () => {
    const ctx = await ctxOf(
      attest({
        a: { value: { pitr: true }, date: "2026-10-01" },
        b: { value: "yes", date: "2026-01-02" },
        c: { value: { enabled: false }, date: "2026-10-01" },
        d: { value: "yes" },
        nested: { x: { value: 1, date: "2026-10-20" } },
      }),
    );
    expect(readAttestation(ctx, "a").status).toBe("ok");
    expect(readAttestation(ctx, "b").status).toBe("stale");
    expect(readAttestation(ctx, "c").status).toBe("negative");
    expect(readAttestation(ctx, "d").status).toBe("missing");
    expect(readAttestation(ctx, "nested.x").status).toBe("ok");
    expect(readAttestation(ctx, "nope").status).toBe("missing");
    // A stale answer drops the rule's finding to MEDIUM; a negative one keeps its severity.
    const stale = await run(ops11DatabaseBackups, attest({ backups: { value: { pitr: true }, date: "2026-01-02" } }));
    expect(stale.map((f) => f.severity)).toEqual(["MEDIUM"]);
    expect(stale[0].evidence).toContain("older than 90 days");
    const off = await run(ops11DatabaseBackups, attest({ backups: { value: { enabled: false }, date: "2026-10-20" } }));
    expect(off.map((f) => f.severity)).toEqual(["HIGH"]);
    expect(await run(ops11DatabaseBackups, attest({ backups: { value: { pitr: true }, date: "2026-10-20" } }))).toEqual([]);
  });
});

describe("HCL reader", () => {
  test("blocks, labels, nested blocks, map attributes, one-liners, comments, heredocs and lists", () => {
    const [r] = parseHcl(
      `# comment
resource "google_sql_database_instance" "db" {
  name = "main" // trailing
  settings {
    tier = "db-f1-micro"
    backup_configuration { enabled = true }
    ip_configuration {
      authorized_networks = [
        "10.0.0.0/8",
      ]
    }
  }
  labels = {
    env = "prod"
  }
  /* block
     comment */
  startup = <<EOF
echo hi
EOF
  deletion_protection = false
}`,
      "main.tf",
    );
    expect(r.labels).toEqual(["google_sql_database_instance", "db"]);
    expect(r.line).toBe(2);
    expect(r.attrs.name).toBe("main");
    expect(r.attrs.deletion_protection).toBe("false");
    expect(r.attrs.startup).toBe("echo hi");
    const settings = r.blocks.find((b) => b.kind === "settings")!;
    expect(settings.blocks.find((b) => b.kind === "backup_configuration")?.attrs.enabled).toBe("true");
    expect(settings.blocks.find((b) => b.kind === "ip_configuration")?.attrs.authorized_networks).toContain("10.0.0.0/8");
    expect(r.blocks.find((b) => b.kind === "labels")?.attrs.env).toBe("prod");
  });
  test("schedule cadence", () => {
    expect(scheduleHours("cron(0 5 * * ? *)")).toBe(24);
    expect(scheduleHours("rate(1 hour)")).toBe(1);
    expect(scheduleHours("@hourly")).toBe(1);
    expect(scheduleHours("0 */6 * * *")).toBe(6);
    expect(scheduleHours("0 3 * * 0")).toBe(168);
    expect(scheduleHours("15 minutes")).toBe(0.25);
  });
});

describe("OPS-11 / IAC-04 on Terraform", () => {
  const tf = (body: string) => ({ "infra/main.tf": body });
  test("Cloud SQL without backups, unencrypted EBS and S3 without SSE", async () => {
    const files = tf(`resource "google_sql_database_instance" "db" {
  settings { tier = "db-f1-micro" }
}
resource "aws_ebs_volume" "data" { size = 10 }
resource "aws_s3_bucket" "uploads" { bucket = "u" }
resource "aws_s3_bucket" "logs" { bucket = "l" }
resource "aws_s3_bucket_server_side_encryption_configuration" "logs" {
  bucket = aws_s3_bucket.logs.id
}`);
    expect((await run(ops11DatabaseBackups, files)).map((f) => f.evidence)).toEqual([
      "google_sql_database_instance.db: no settings.backup_configuration block",
    ]);
    expect((await run(iac04EncryptionAtRest, files)).map((f) => f.evidence)).toEqual([
      "aws_ebs_volume.data: encrypted not set (defaults to false)",
      "aws_s3_bucket.uploads: no server-side encryption configuration",
    ]);
  });
  test("a well-configured RDS instance is silent", async () => {
    const files = tf(`resource "aws_db_instance" "main" {
  backup_retention_period = 14
  storage_encrypted       = true
  deletion_protection     = true
  skip_final_snapshot     = false
}`);
    expect(await run(ops11DatabaseBackups, files)).toEqual([]);
    expect(await run(iac04EncryptionAtRest, files)).toEqual([]);
  });
  test("self-hosted Postgres in compose needs a backup job", async () => {
    const compose = { "docker-compose.yml": "services:\n  db:\n    image: postgres:16\n" };
    expect((await run(ops11DatabaseBackups, compose))[0]?.evidence).toContain("has no backup job");
    const withJob = { "docker-compose.yml": `${compose["docker-compose.yml"]}  backup:\n    image: prodrigestivill/postgres-backup-local\n` };
    expect(await run(ops11DatabaseBackups, withJob)).toEqual([]);
  });
  test("CDK encryption off", async () => {
    const out = await run(iac04EncryptionAtRest, {
      "package.json": JSON.stringify({ dependencies: { "aws-cdk-lib": "2.170.0" } }),
      "infra/stack.ts": 'import * as rds from "aws-cdk-lib/aws-rds";\nnew rds.DatabaseInstance(this, "Db", { storageEncrypted: false });',
    });
    expect(out.map((f) => `${f.file}:${f.line}`)).toEqual(["infra/stack.ts:2"]);
  });
});

describe("OPS-12", () => {
  test("a scheduled restore workflow counts as evidence", async () => {
    const wf = {
      ".github/workflows/restore.yml":
        'on:\n  schedule:\n    - cron: "0 6 1 * *"\njobs:\n  drill:\n    steps:\n      - run: pg_restore -d $SCRATCH_URL dump.sql\n',
    };
    expect(await run(ops12RestoreDrill, wf)).toEqual([]);
    expect((await run(ops12RestoreDrill, {})).length).toBe(1);
  });
});

describe("OPS-16", () => {
  const runbook = (rpo: string) => ({ "RUNBOOK.md": `# Runbook\nRTO: 4 hours\nRPO: ${rpo}\n` });
  test("an RPO shorter than the real backup interval is HIGH", async () => {
    const daily = attest({ backups: { value: { provider: "neon", interval: "daily" }, date: "2026-10-20" } });
    const out = await run(ops16DrTargets, { ...runbook("1 hour"), ...daily });
    expect(out.map((f) => [f.severity, f.file, f.line])).toEqual([["HIGH", "RUNBOOK.md", 3]]);
    expect(out[0].evidence).toContain("backups run every 24 h");
    expect(await run(ops16DrTargets, { ...runbook("24 hours"), ...daily })).toEqual([]);
    // RDS automated backups give point-in-time recovery: a 1-hour RPO holds.
    expect(await run(ops16DrTargets, { ...runbook("1 hour"), "main.tf": 'resource "aws_db_instance" "x" {\n  backup_retention_period = 7\n}' })).toEqual([]);
  });
});

describe("OPS-18", () => {
  test("error UIs that render error.message fire; digest-only ones don't", async () => {
    const base = {
      "app/layout.tsx": "export default function L({ children }) { return children; }",
      "app/not-found.tsx": "",
      "app/global-error.tsx": "",
      "app/loading.tsx": "",
    };
    const leak = await run(ops18ErrorStates, {
      ...base,
      "app/error.tsx": '"use client";\nexport default function E({ error }) {\n  return <p>{error.message}</p>;\n}',
    });
    expect(leak.map((f) => `${f.file}:${f.line}`)).toEqual(["app/error.tsx:3"]);
    expect(
      await run(ops18ErrorStates, { ...base, "app/error.tsx": '"use client";\nexport default function E({ error }) { return <p>{error.digest}</p>; }' }),
    ).toEqual([]);
  });
  test("SvelteKit needs +error.svelte", async () => {
    const out = await run(ops18ErrorStates, {
      "package.json": JSON.stringify({ devDependencies: { "@sveltejs/kit": "2.0.0" } }),
      "svelte.config.js": "export default {};",
      "src/routes/+page.svelte": "<h1>hi</h1>",
    });
    expect(out.map((f) => f.evidence)).toEqual(["missing src/routes/+error.svelte"]);
  });
});

describe("OPS-10", () => {
  test("axios and Python requests/clients; timeouts and signals pass", async () => {
    const out = await run(ops10OutboundTimeouts, {
      "app/api/a/route.ts": `import axios from "axios";
export async function GET() {
  await axios.get("https://x.test");
  await axios.post("https://x.test", {}, { timeout: 5000 });
  await fetch("https://x.test", { signal: AbortSignal.timeout(5000) });
  await fetch("https://x.test", { method: "POST" });
  return Response.json({});
}`,
    });
    expect(out.map((f) => f.line).sort((a, b) => a - b)).toEqual([3, 6]);
    const py = await run(ops10OutboundTimeouts, {
      "package.json": "{}",
      "requirements.txt": "fastapi==0.115.0\nrequests==2.32.0\nopenai==1.50.0\n",
      "main.py": `import requests
from fastapi import FastAPI
from openai import OpenAI
app = FastAPI()
client = OpenAI(timeout=30.0)
slow = OpenAI()

@app.get("/x")
def x():
    requests.get("https://x.test")
    requests.get("https://x.test", timeout=5)
    return {}
`,
    });
    expect(py.map((f) => f.line).sort((a, b) => a - b)).toEqual([6, 10]);
  });
});

describe("FIN-08", () => {
  test("an IaC budget covers AWS; SaaS vendors still need an attested budget", async () => {
    const tf = { "main.tf": 'resource "aws_s3_bucket" "b" {}\nresource "aws_budgets_budget" "monthly" {\n  limit_amount = "100"\n}' };
    const all = (await run(fin08ProviderBudgets, tf)).map((f) => f.evidence);
    expect(all.some((e) => e.includes("budgets.aws"))).toBe(false);
    expect(all.some((e) => e.includes("attest.budgets.openai"))).toBe(true);
    expect(all.some((e) => e.includes("attest.budgets.vercel"))).toBe(true);
  });
});
