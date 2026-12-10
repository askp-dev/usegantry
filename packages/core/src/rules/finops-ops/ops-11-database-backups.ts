import { attestExample, emitAttestation } from "../attest-helpers";
import { defineRule } from "../helpers";
import { backupFacts } from "./ops-helpers";

export const ops11DatabaseBackups = defineRule(
  { id: "OPS-11", pillar: "FINOPS_OPS", severity: "HIGH", title: "Database Backups Disabled or Absent", scope: "repo" },
  (ctx, emit) => {
    const facts = backupFacts(ctx);
    for (const i of facts.issues)
      emit({ file: i.file, line: i.line, evidence: i.evidence, impact: i.impact, agentRemediationPrompt: `In ${i.file}:${i.line}, ${i.fix}.` });
    if (facts.source !== "attest") return;
    // Hosted database (Supabase, Neon, PlanetScale…) with no IaC: the dated answer is the evidence.
    emitAttestation(ctx, emit, "backups", {
      evidencePrefix: "hosted database with no backup configuration in IaC",
      impact:
        "Nobody has confirmed the production database is backed up. On free and hobby tiers it often isn't (or keeps one day), so one bad migration or deleted row can be permanent.",
      agentRemediationPrompt: `Turn on automated backups with point-in-time recovery at the database provider (Supabase: Database → Backups → PITR; Neon: history retention), then record it in gantry.config.json: ${attestExample("backups", { provider: "supabase", pitr: true, retentionDays: 7 })}. A \`{ "enabled": false }\` answer keeps this finding open.`,
    });
  },
);
