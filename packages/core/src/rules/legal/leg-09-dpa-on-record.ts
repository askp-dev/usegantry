import { attestExample, readAttestation } from "../attest-helpers";
import { defineRule } from "../helpers";

const REGISTER = /(^|\/)dpa[-_]register\.md$/i;
const DATE = /\b\d{4}-\d{2}-\d{2}\b/;

export const leg09DpaOnRecord = defineRule(
  { id: "LEG-09", pillar: "LEGAL", severity: "HIGH", title: "Sub-processor With No DPA on Record", scope: "repo" },
  (ctx, emit) => {
    if (!ctx.detectedSubprocessors.length) return;
    const register = ctx.files.all.find((f) => REGISTER.test(f));
    const rows = register ? ctx.getText(register).split("\n") : [];
    const seen = new Set<string>();
    for (const s of ctx.detectedSubprocessors) {
      if (seen.has(s.id)) continue;
      seen.add(s.id);
      const names = [
        s.entityName.replace(/\s*\(.*?\)/g, "").replace(/,?\s*(Inc|LLC|L\.L\.C|Ltd|GmbH|Corp|Corporation|B\.V|plc)\.?$/i, ""),
        s.id.replace(/-/g, " "),
        s.id,
      ]
        .map((n) => n.trim().toLowerCase())
        .filter((n) => n.length >= 3);
      if (rows.some((r) => r.startsWith("|") && names.some((n) => r.toLowerCase().includes(n)) && DATE.test(r))) continue;
      const a = readAttestation(ctx, `dpas.${s.id}`);
      if (a.status === "ok") continue;
      const noDpa = !s.dpaUrl;
      emit({
        file: register ?? "gantry.config.json",
        line: 1,
        nodeRef: `vendor:${s.id}`,
        ...(a.status === "stale" ? { severity: "MEDIUM" as const } : {}),
        evidence: `${s.entityName} (${s.category}, via ${s.detectedVia ?? s.pkg}): ${noDpa ? "vendor offers no standard DPA; " : ""}no dated row in ${register ?? "legal/dpa-register.md"}; ${a.evidence}`,
        impact: noDpa
          ? `${s.entityName} publishes no data processing agreement, so sending it personal data has no GDPR Art. 28 contract behind it. Negotiate one, or stop sending it personal data.`
          : `You send ${s.dataProcessed.join(", ") || "personal data"} to ${s.entityName} with no signed DPA on record. GDPR Art. 28(3) requires a written processor contract, and enterprise customers ask for the list in every security review.`,
        agentRemediationPrompt: noDpa
          ? `Ask ${s.entityName} for a DPA (or replace it with a vendor that signs one). Record the outcome as a dated row in legal/dpa-register.md or ${attestExample(`dpas.${s.id}`, { signed: true })} in gantry.config.json.`
          : `Accept ${s.entityName}'s DPA (${s.dpaUrl}; most are click-through in the dashboard), then add a row \`| ${s.entityName} | ${s.dpaUrl} | <signed YYYY-MM-DD> |\` to legal/dpa-register.md or set ${attestExample(`dpas.${s.id}`, { signed: true, url: s.dpaUrl })} in gantry.config.json.`,
      });
    }
  },
);
