/** Shared facts for the ops-readiness rules (OPS-06..18, IAC-04, FIN-08); later CI-02 reuses `deployFile`. */
import { bool, child, iacResources } from "../../context/iac";
import type { RepoContext } from "../../context/types";
import { readAttestation } from "../attest-helpers";
import { composeServices, imageName } from "../infra/infra-helpers";

const DEPLOY_FILES = [
  "vercel.json",
  "fly.toml",
  "render.yaml",
  "railway.json",
  "railway.toml",
  "netlify.toml",
  "wrangler.toml",
  "wrangler.json",
  "wrangler.jsonc",
  "Dockerfile",
  "Containerfile",
  "Procfile",
  "app.yaml",
  "serverless.yml",
  "serverless.ts",
  "sst.config.ts",
  "template.yaml",
  "amplify.yml",
];

/** The deploy config that makes this repo a deployable app (vercel.json, fly.toml, render.yaml, Dockerfile, wrangler…). */
export function deployFile(ctx: RepoContext): string | undefined {
  return DEPLOY_FILES.find((f) => ctx.hasFile(f));
}

/**
 * Something that runs in production: a deploy config, or a web framework with routes/pages. Libraries,
 * CLIs and scripts are left alone by the ops rules.
 */
export function isDeployableApp(ctx: RepoContext): boolean {
  return !!deployFile(ctx) || (ctx.framework !== "unknown" && (ctx.routes.length > 0 || ctx.files.frontendComponents.length > 0));
}

/** File a repo-level ops finding points at. */
export const opsAnchor = (ctx: RepoContext) =>
  deployFile(ctx) ?? (ctx.hasFile("package.json") ? "package.json" : (ctx.routes[0]?.file ?? ctx.files.all[0] ?? "package.json"));

/** A production (non-dev) dependency whose name matches. */
export function prodDep(ctx: RepoContext, re: RegExp): string | undefined {
  for (const d of ctx.dependencies.values()) if (!d.isDev && re.test(d.name)) return d.name;
}

const DB_DEP =
  /^(?:pg|postgres|mysql2?|mongodb|mongoose|@neondatabase\/serverless|@planetscale\/database|@libsql\/client|@vercel\/postgres|better-sqlite3|kysely|typeorm|sequelize|psycopg2?(?:-binary)?|psycopg|asyncpg|sqlalchemy|sqlmodel|django|pymongo|motor|github\.com\/jackc\/pgx(?:\/v\d)?|github\.com\/lib\/pq|gorm\.io\/gorm|github\.com\/go-sql-driver\/mysql|sqlx|diesel|sea-orm|tokio-postgres)$/;
const DB_COMPOSE =
  /^(?:postgres(?:ql)?|postgis|pgvector|timescaledb(?:-ha)?|mysql(?:-server)?|mariadb|percona(?:-server)?|mongo(?:db)?(?:-community-server)?)$/;

/** The app keeps primary data in a database (hosted or self-hosted). */
export function hasDatabase(ctx: RepoContext): boolean {
  const s = ctx.stack;
  return (
    s.supabase ||
    s.prisma ||
    s.drizzle ||
    s.sqlalchemy ||
    ctx.dbTables.size > 0 ||
    !!prodDep(ctx, DB_DEP) ||
    ctx.detectedSubprocessors.some((v) => /Database|Backend-as-a-Service/.test(v.category))
  );
}

/** Self-hosted primary databases in compose files. */
const composeDatabases = (ctx: RepoContext) => composeServices(ctx).filter((s) => s.image && DB_COMPOSE.test(imageName(s.image)));

const DB_RESOURCE =
  /^(?:aws_db_instance|aws_rds_cluster|google_sql_database_instance|azurerm_(?:postgresql|mysql|mssql)\w*(?:server|database)|digitalocean_database_cluster)$/;

export type BackupIssue = { file: string; line: number; evidence: string; impact: string; fix: string };
export type BackupFacts = {
  /** Where the answer came from: IaC/compose (code), attestation, or nowhere (no database). */
  source: "iac" | "attest" | "none";
  issues: BackupIssue[];
  /** Real backup interval in hours (PITR ≈ 5 min), when it can be read. */
  intervalHours?: number;
  /** Where the interval came from, for evidence. */
  intervalFrom?: string;
};

const cache = new WeakMap<RepoContext, BackupFacts>();

/** Backup configuration for the repo's databases. Shared by OPS-11 (fires on `issues`) and OPS-16 (compares RPO with `intervalHours`). */
export function backupFacts(ctx: RepoContext): BackupFacts {
  const hit = cache.get(ctx);
  if (hit) return hit;
  const facts = readBackupFacts(ctx);
  cache.set(ctx, facts);
  return facts;
}

function readBackupFacts(ctx: RepoContext): BackupFacts {
  const issues: BackupIssue[] = [];
  const dbs = iacResources(ctx, DB_RESOURCE);
  const composeDbs = composeDatabases(ctx);
  let interval: number | undefined;
  let from: string | undefined;
  const cadence = (h: number, why: string) => {
    if (interval === undefined || h > interval) [interval, from] = [h, why];
  };
  for (const r of dbs) {
    const [type, name] = r.labels;
    const id = `${type}.${name}`;
    const a = r.attrs;
    if (/^aws_(?:db_instance|rds_cluster)$/.test(type)) {
      const retention = Number(a.backup_retention_period);
      if (a.backup_retention_period !== undefined && retention === 0)
        issues.push({
          file: r.file,
          line: r.line,
          evidence: `${id}: backup_retention_period = 0`,
          impact: "Automated backups and point-in-time recovery are off, so a bad migration, a deleted table or ransomware loses the data for good.",
          fix: `set \`backup_retention_period = 7\` (or more) on ${id}`,
        });
      else if (retention > 0 || a.backup_retention_period === undefined) cadence(5 / 60, `${id} automated backups (PITR)`);
      if (bool(a.skip_final_snapshot) === true)
        issues.push({
          file: r.file,
          line: r.line,
          evidence: `${id}: skip_final_snapshot = true`,
          impact: "Destroying or replacing this database (a `terraform destroy` or a forced replacement) deletes it with no final snapshot.",
          fix: `set \`skip_final_snapshot = false\` and a \`final_snapshot_identifier\` on ${id}`,
        });
      if (bool(a.deletion_protection) === false)
        issues.push({
          file: r.file,
          line: r.line,
          evidence: `${id}: deletion_protection = false`,
          impact: "One mistaken `terraform apply` or console click can delete the production database.",
          fix: `set \`deletion_protection = true\` on ${id}`,
        });
    } else if (type === "google_sql_database_instance") {
      const bc = child(child(r, "settings"), "backup_configuration");
      if (bool(bc?.attrs.enabled) !== true)
        issues.push({
          file: r.file,
          line: r.line,
          evidence: `${id}: ${bc ? "backup_configuration.enabled = false" : "no settings.backup_configuration block"}`,
          impact: "Cloud SQL takes no automated backups, so lost or corrupted data can't be recovered.",
          fix: `add \`settings { backup_configuration { enabled = true, point_in_time_recovery_enabled = true } }\` to ${id}`,
        });
      else cadence(bool(bc?.attrs.point_in_time_recovery_enabled) ? 5 / 60 : 24, `${id} backup_configuration`);
      if (bool(a.deletion_protection) === false)
        issues.push({
          file: r.file,
          line: r.line,
          evidence: `${id}: deletion_protection = false`,
          impact: "One mistaken `terraform apply` can delete the production database.",
          fix: `set \`deletion_protection = true\` on ${id}`,
        });
    }
  }
  // AWS Backup plans: the coarsest schedule sets the cadence.
  for (const plan of iacResources(ctx, /^aws_backup_plan$/))
    for (const rule of plan.blocks.filter((b) => b.kind === "rule")) {
      const h = scheduleHours(rule.attrs.schedule ?? "");
      if (h) cadence(h, `${plan.labels.join(".")} schedule ${rule.attrs.schedule}`);
    }
  if (composeDbs.length) {
    const job = composeServices(ctx).find((s) => /backup|pgbackrest|wal-g|barman|pg_dump|mysqldump/i.test(`${s.name} ${s.image ?? ""}`));
    const script = ctx.files.all.find(
      (f) => /backup/i.test(f) && /\.(?:sh|ts|js|py|ya?ml)$/.test(f) && /pg_dump|pg_basebackup|mysqldump|mongodump|wal-g|pgbackrest/.test(ctx.getText(f)),
    );
    if (!job && !script)
      for (const s of composeDbs)
        issues.push({
          file: s.file,
          line: s.line,
          evidence: `compose service ${s.name} (${s.image}) has no backup job`,
          impact: "The self-hosted database lives on one volume with nothing copying it off the box; a disk failure or `docker volume rm` loses everything.",
          fix: `add a backup service (e.g. \`prodrigestivill/postgres-backup-local\` with \`SCHEDULE=@hourly\`) or a scheduled \`pg_dump\` job that ships dumps off the host for service ${s.name}`,
        });
    else cadence(24, job ? `compose service ${job.name}` : (script as string));
  }
  if (dbs.length || composeDbs.length) return { source: "iac", issues, intervalHours: interval, intervalFrom: from };
  if (!hasDatabase(ctx)) return { source: "none", issues };
  // Hosted database with no IaC (Supabase, Neon…): the attested answer is the evidence.
  const att = readAttestation(ctx, "backups");
  if (att.status === "ok" || att.status === "stale") {
    const v = att.value as Record<string, unknown> | string;
    const h =
      typeof v === "object" && v && v.pitr === true
        ? 5 / 60
        : scheduleHours(String((typeof v === "object" && v ? (v.interval ?? v.frequency ?? v.schedule) : v) ?? ""));
    if (h !== undefined) [interval, from] = [h, `attest.backups (${att.date})`];
  }
  return { source: "attest", issues, intervalHours: interval, intervalFrom: from };
}

/** `cron(0 5 * * ? *)`, `rate(1 hour)`, `@hourly`, `daily`, `1h`, `15 minutes` → hours between runs. */
export function scheduleHours(s: string): number | undefined {
  const t = s.trim().toLowerCase();
  if (!t) return;
  const dur = /(\d+(?:\.\d+)?)\s*(m|min|minutes?|h|hrs?|hours?|d|days?|w|weeks?)\b/.exec(t);
  if (dur) return toHours(Number(dur[1]), dur[2]);
  if (/hourly/.test(t)) return 1;
  if (/daily|nightly|@midnight/.test(t)) return 24;
  if (/weekly/.test(t)) return 168;
  if (/monthly/.test(t)) return 720;
  const cron = /cron\(([^)]+)\)/.exec(t)?.[1] ?? (/^[\d*/,?-]+(?:\s+[\d*/,?a-z-]+){4,5}$/.test(t) ? t : undefined);
  if (!cron) return;
  const [min, hour, dom, , dow] = cron.split(/\s+/);
  if (dow && !/^[*?]$/.test(dow)) return 168;
  if (dom && !/^[*?]$/.test(dom) && !dom.startsWith("*/")) return 720;
  if (hour === "*" || hour?.startsWith("*/")) return hour === "*" ? (min?.startsWith("*/") ? Number(min.slice(2)) / 60 : 1) : Number(hour.slice(2));
  return 24 / Math.max(1, (hour ?? "").split(",").length);
}

export function toHours(n: number, unit: string): number {
  if (/^m/.test(unit)) return n / 60;
  if (/^h/.test(unit)) return n;
  if (/^d/.test(unit)) return n * 24;
  return n * 168;
}

const RUNBOOK_RE =
  /(?:^|\/)(?:runbook|incident|on-?call|disaster[-_]?recovery|dr(?=[-_.])|playbook)[\w.-]*\.(?:md|mdx|txt)$|(?:^|\/)docs\/(?:runbooks?|incidents?)\//i;

/** Runbook / incident / DR docs (RUNBOOK.md, docs/runbooks/*, docs/incident*, DISASTER_RECOVERY.md…). */
export function runbookDocs(ctx: RepoContext): string[] {
  return ctx.files.all.filter((f) => RUNBOOK_RE.test(f) && !/node_modules\//.test(f));
}
