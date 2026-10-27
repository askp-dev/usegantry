import { isDeployStep, packageScripts, pendingMigrations, workflows } from "../../context/workflows";
import { readAttestation } from "../attest-helpers";
import { defineRule, lineAt } from "../helpers";

const PUSH = /\b(?:prisma\s+db\s+push|drizzle-kit\s+push(?::\w+)?|prisma\s+migrate\s+reset)\b/;
/** Scripts that run on build, start or deploy (directly or as a pre/post hook). */
const SHIP_SCRIPT = /^(?:pre|post)?(?:build|start|deploy|release|install|migrate:prod|vercel-build|heroku-postbuild)(?::\w+)?$/;
const DESTRUCTIVE: Array<[RegExp, string]> = [
  [/\bdrop\s+table\b/i, "DROP TABLE"],
  [/\balter\s+table\b[^;]*?\bdrop\s+(?:column\b|(?!constraint|index|default|not\b)\w)/i, "DROP COLUMN"],
  [/\brename\s+column\b|\balter\s+table\b[^;]*?\brename\s+(?!to\b)\w/i, "RENAME COLUMN"],
];
const ADD_NOT_NULL =
  /\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([\w."]+)[^;]*?\badd\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?[\w"]+\s+[^;,]*?\bnot\s+null\b[^;,]*/gi;

const fixPush =
  "replace it with `prisma migrate deploy` (or `drizzle-kit migrate`) so only reviewed, committed migrations run, and generate those with `prisma migrate dev --name <change>` locally";

export const ops09UnsafeMigrations = defineRule(
  { id: "OPS-09", pillar: "FINOPS_OPS", severity: "HIGH", title: "Unsafe Database Migration Practice" },
  (ctx, emit) => {
    for (const s of packageScripts(ctx)) {
      const m = PUSH.exec(s.cmd);
      if (!m || !SHIP_SCRIPT.test(s.name)) continue;
      emit({
        file: s.file,
        line: s.line,
        evidence: `"${s.name}": "${s.cmd}"`,
        impact: `\`${m[0]}\` syncs the schema straight to the production database on every ${s.name}, with no migration history; it drops columns it doesn't see in the schema (data loss) and can't be rolled back.`,
        agentRemediationPrompt: `In ${s.file}, change the \`${s.name}\` script: ${fixPush}.`,
      });
    }
    for (const wf of workflows(ctx))
      for (const job of wf.jobs) {
        if (!job.steps.some(isDeployStep) && !/prod/i.test(job.environment ?? "")) continue;
        for (const s of job.steps) {
          const m = s.run ? PUSH.exec(s.run) : null;
          if (m)
            emit({
              file: wf.file,
              line: s.line,
              evidence: `deploy job \`${job.id}\` runs \`${m[0]}\``,
              impact: `\`${m[0]}\` in the deploy pipeline pushes schema changes to production without a migration, silently dropping data the schema no longer mentions.`,
              agentRemediationPrompt: `In ${wf.file}:${s.line}, ${fixPush}.`,
            });
        }
      }
    for (const file of ctx.files.all) {
      if (!/\.[cm]?[jt]s$/.test(file) || file.includes("node_modules/")) continue;
      const text = ctx.getText(file);
      if (!text.includes("synchronize") && !text.includes(".sync(")) continue;
      const ci = ctx.getCode(file);
      if (!/\bsynchronize\b|\.sync\s*\(/.test(ci.masked)) continue;
      const orm = /typeorm|TypeOrmModule|DataSource/.test(ci.noComments) ? "TypeORM" : /sequelize/i.test(ci.noComments) ? "Sequelize" : "";
      if (!orm) continue;
      const re = orm === "TypeORM" ? /\bsynchronize\s*:\s*true\b/g : /\.sync\s*\(\s*\{[^}]*\b(?:force|alter)\s*:\s*true/g;
      for (const m of ci.masked.matchAll(re)) {
        const line = ci.lineOf(m.index ?? 0);
        emit({
          file,
          line,
          evidence: ci.snippet(m.index ?? 0),
          impact: `${orm} rewrites the live schema at startup to match the entities, so renaming a field drops its column and its data in production.`,
          agentRemediationPrompt: `In ${file}:${line}, ${orm === "TypeORM" ? 'set `synchronize: false` (or `synchronize: process.env.NODE_ENV !== "production"`) and add migrations with `typeorm migration:generate`, run by `migrationsRun: true` or a deploy step' : "remove `{ force/alter: true }` from `sequelize.sync()` in production and use `sequelize-cli db:migrate` migrations instead"}.`,
        });
      }
    }
    const last = readAttestation(ctx, "lastAppliedMigration");
    const applied = last.status === "ok" || last.status === "stale" ? String(last.value) : undefined;
    for (const mig of pendingMigrations(ctx, applied)) {
      const earlier = mig.earlier.map((m) => m.text).join("\n");
      const issues: Array<[number, string]> = [];
      for (const [re, label] of DESTRUCTIVE) {
        const m = re.exec(mig.text);
        if (m) issues.push([m.index, label]);
      }
      for (const m of mig.text.matchAll(ADD_NOT_NULL)) {
        const table = m[1].replace(/"/g, "").split(".").pop() as string;
        const existing = new RegExp(`\\bcreate\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?(?:["\\w]+\\.)?"?${table}"?[\\s(]`, "i").test(earlier);
        if (existing && !/\bdefault\b/i.test(m[0])) issues.push([m.index ?? 0, `ADD COLUMN … NOT NULL with no default on existing table ${table}`]);
      }
      for (const [pos, label] of issues) {
        const line = lineAt(mig.text, pos);
        emit({
          file: mig.file,
          line,
          evidence: `pending migration ${mig.file}: ${label}\n${mig.text.split("\n")[line - 1]?.trim() ?? ""}`,
          impact: `During the deploy the old app version is still serving while this migration runs; ${label.startsWith("ADD") ? "the insert path it uses fails on the new NOT NULL column, and on a large table the rewrite locks it" : `its queries still reference what ${label} removes, so requests fail until the new version is live, and the data can't be brought back by a rollback`}.`,
          agentRemediationPrompt: label.startsWith("ADD")
            ? `In ${mig.file}:${line}, add the column as nullable (or with a \`DEFAULT\`), backfill it in a separate step, and add \`NOT NULL\` in a later migration once every row has a value.`
            : `Split ${mig.file} into expand/contract steps: ship code that stops using the old ${label.includes("TABLE") ? "table" : "column"} first (or writes both names for a rename), deploy, and only then drop or rename it in a later migration. Take a backup before running it.`,
        });
      }
    }
  },
);
