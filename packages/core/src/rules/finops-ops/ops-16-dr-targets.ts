import { defineRule } from "../helpers";
import { backupFacts, hasDatabase, isDeployableApp, opsAnchor, runbookDocs, toHours } from "./ops-helpers";

const DURATION = String.raw`(\d+(?:\.\d+)?)\s*(m|mins?|minutes?|h|hrs?|hours?|d|days?|w|weeks?)\b`;
const RTO = new RegExp(String.raw`\b(?:RTO|recovery\s+time\s+objective)\b[^\n\d]{0,40}${DURATION}`, "i");
const RPO = new RegExp(String.raw`\b(?:RPO|recovery\s+point\s+objective)\b[^\n\d]{0,40}${DURATION}`, "i");

const fmt = (h: number) => (h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${+h.toFixed(1)} h` : `${+(h / 24).toFixed(1)} days`);

export const ops16DrTargets = defineRule(
  { id: "OPS-16", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "Disaster Recovery Targets Undefined", scope: "repo" },
  (ctx, emit) => {
    if (!isDeployableApp(ctx)) return;
    const docs = runbookDocs(ctx);
    let rto: RegExpExecArray | null = null;
    let rpo: { m: RegExpExecArray; file: string } | undefined;
    for (const f of docs) {
      const t = ctx.getText(f);
      rto ??= RTO.exec(t);
      const m = RPO.exec(t);
      if (m && !rpo) rpo = { m, file: f };
    }
    const needRpo = hasDatabase(ctx);
    const missing = [!rto && "RTO", needRpo && !rpo && "RPO"].filter(Boolean) as string[];
    if (missing.length) {
      emit({
        file: docs[0] ?? opsAnchor(ctx),
        line: 1,
        evidence: `no stated ${missing.join(" or ")} in ${docs.length ? docs.join(", ") : "any runbook or DR doc"}`,
        impact:
          "Nobody has written down how long an outage may last (RTO) or how much data may be lost (RPO), so backup and on-call choices are made blind and customers get no honest answer.",
        agentRemediationPrompt: `Add a "Disaster recovery" section to ${docs[0] ?? "RUNBOOK.md"} stating targets as numbers, e.g. "RTO: 4 hours" and "RPO: 24 hours", and make sure the backup schedule actually meets the RPO.`,
      });
      return;
    }
    if (!rpo) return;
    // A stated RPO shorter than the real backup interval is a promise the backups can't keep.
    const facts = backupFacts(ctx);
    const stated = toHours(Number(rpo.m[1]), rpo.m[2].toLowerCase());
    if (facts.intervalHours === undefined || stated >= facts.intervalHours) return;
    const t = ctx.getText(rpo.file);
    const line = t.slice(0, rpo.m.index).split("\n").length;
    emit({
      file: rpo.file,
      line,
      severity: "HIGH",
      evidence: `stated RPO ${fmt(stated)} but backups run every ${fmt(facts.intervalHours)} (${facts.intervalFrom})`,
      impact: `The runbook promises at most ${fmt(stated)} of lost data, but the backups only allow recovery to the last ${fmt(facts.intervalHours)} snapshot, so a real incident loses far more data than anyone signed up for.`,
      agentRemediationPrompt: `Either turn on point-in-time recovery / more frequent backups so the interval is under ${fmt(stated)}, or change the RPO in ${rpo.file}:${line} to ${fmt(facts.intervalHours)} or more.`,
    });
  },
);
