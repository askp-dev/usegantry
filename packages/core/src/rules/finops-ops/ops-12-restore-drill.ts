import { attestExample, emitAttestation } from "../attest-helpers";
import { defineRule } from "../helpers";
import { hasDatabase } from "./ops-helpers";

const RESTORE =
  /\bpg_restore\b|\bsupabase\s+db\s+(?:dump|reset|restore)\b|\bpsql\b[^\n]*(?:\s-f\s|<)|\bmysql\b[^\n]*<|\bmongorestore\b|\bneonctl\s+branches?\s+(?:create|restore)\b|\baws\s+rds\s+restore-db-\w+|\bgcloud\s+sql\s+backups\s+restore\b|\bwal-g\s+backup-fetch\b|\bpgbackrest\b[^\n]*\brestore\b/;
const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$|^\.gitlab-ci\.ya?ml$|^\.circleci\/config\.ya?ml$/;
const SCRIPT = /(?:^|\/)[\w.-]*restore[\w.-]*\.(?:sh|ts|js|mjs|py)$|(?:^|\/)scripts\/[\w.-]+\.(?:sh|ts|js|mjs|py)$/i;

export const ops12RestoreDrill = defineRule(
  { id: "OPS-12", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "Restore Never Tested", scope: "repo" },
  (ctx, emit) => {
    if (!hasDatabase(ctx)) return;
    // Evidence in code: a scheduled CI job, or a restore script, that loads a dump into a scratch database.
    for (const f of ctx.files.all) {
      const wf = WORKFLOW.test(f);
      if (!wf && !SCRIPT.test(f)) continue;
      const t = ctx.getText(f);
      if (RESTORE.test(t) && (!wf || /^\s*schedule\s*:|\bworkflow_dispatch\b|^\s*-?\s*cron\s*:/m.test(t))) return;
    }
    emitAttestation(ctx, emit, "lastRestoreDrill", {
      evidencePrefix: "no scheduled workflow or script restores a backup into a scratch database",
      impact:
        "Backups that have never been restored are a hope, not a plan: a wrong format, a missing extension or an expired key is discovered during the outage.",
      agentRemediationPrompt: `Add a scheduled restore drill (e.g. \`.github/workflows/restore-drill.yml\` on \`schedule: - cron: "0 6 1 * *"\` that dumps production with \`pg_dump\`/\`supabase db dump\`, runs \`pg_restore\` into a throwaway Postgres service container and checks row counts). If you drill by hand, record the last one in gantry.config.json: ${attestExample("lastRestoreDrill", { restoredTo: "scratch", rowsChecked: true })}, and redo it at least every 90 days.`,
    });
  },
);
