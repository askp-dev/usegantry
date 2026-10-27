import { defineRule } from "../helpers";
import { privacyPolicy, retentionTables } from "./legal-facts";

const RETENTION_TEXT = /\bretain|\bretention\b|delete[ds]? (?:it |them |your data )?after|kept for|stored for|keep (?:it|them|your \w+) for|for as long as/i;

export const leg07RetentionSchedule = defineRule(
  { id: "LEG-07", pillar: "LEGAL", severity: "MEDIUM", title: "No Data Retention Schedule", scope: "repo" },
  (ctx, emit) => {
    const policy = privacyPolicy(ctx);
    const tables = retentionTables(ctx);
    const fix =
      "Run `gantry legal --sync` to add the generated RETENTION block (it lists each table and its cleanup period) to the privacy policy, then review the periods.";
    if (policy && !RETENTION_TEXT.test(policy.text) && (tables.length || ctx.dbTables.size))
      emit({
        file: policy.file,
        line: 1,
        evidence: `${policy.file} never says how long data is kept (no retain/retention/"delete after"/"kept for")`,
        impact:
          "GDPR Art. 5(1)(e) and 13(2)(a) require a stated retention period for personal data, and CCPA/CPRA requires one per category. A policy without one is a standard regulator and enterprise-security-review finding.",
        agentRemediationPrompt: `${fix} Or add a "Data retention" section to ${policy.file} stating how long account data, logs and messages are kept and when they're deleted.`,
      });
    for (const t of tables) {
      if (t.cleanup) continue;
      emit({
        file: t.file,
        line: t.line,
        nodeRef: `table:${t.table}`,
        evidence: `${t.table} (${t.file}): no scheduled cleanup (pg_cron, cron route, TTL index or DELETE … WHERE created_at <)`,
        impact: `Rows in ${t.table} are kept forever. Breaches expose years of logs/messages instead of weeks, deletion promises in the policy are false, and storage grows without bound.`,
        agentRemediationPrompt: `Add a scheduled purge for ${t.table}, e.g. a Supabase migration \`select cron.schedule('purge-${t.table}', '0 3 * * *', $$delete from ${t.table} where created_at < now() - interval '90 days'$$);\` (or a cron route calling \`deleteMany({ where: { createdAt: { lt: cutoff } } })\` protected by CRON_SECRET), then run \`gantry legal --sync\` so the RETENTION block shows the period.`,
      });
    }
  },
);
