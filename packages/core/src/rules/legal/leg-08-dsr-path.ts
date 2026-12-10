import { defineRule } from "../helpers";
import { dsrFacts, euCaSignals, privacyPolicy } from "./legal-facts";

export const leg08DsrPath = defineRule(
  { id: "LEG-08", pillar: "LEGAL", severity: "HIGH", title: "No Data-Subject Request Path (GDPR/CCPA)", scope: "repo" },
  (ctx, emit) => {
    const signals = euCaSignals(ctx);
    if (!signals.length) return;
    const dsr = dsrFacts(ctx);
    // The response window has to be in the policy either way; an in-app export/delete route stands in for a contact.
    const missing = [!dsr.window && "response timeframe", !dsr.contact && !dsr.route && "request contact or in-app route"].filter(Boolean) as string[];
    if (!missing.length) return;
    const policy = privacyPolicy(ctx);
    emit({
      file: policy?.file ?? "package.json",
      line: 1,
      evidence: `${signals.join("; ")}; policy missing: ${missing.join(", ")}${dsr.route ? ` (in-app: ${dsr.route})` : "; no in-app export/delete route"}`,
      impact:
        "GDPR Art. 12–22 and CCPA §1798.130 require a documented way to access, correct and delete personal data, answered within one month (GDPR) or 45 days (CCPA). Without one, requests get lost and each missed deadline is a complaint to a regulator.",
      agentRemediationPrompt: `Run \`gantry legal --sync\` to add the generated DSR block to ${policy?.file ?? `${ctx.config.legalDir}/privacy-policy.md`} (set \`contactEmail\` in gantry.config.json first): it names the contact, the rights (access, correction, deletion, portability, opt-out of sale/sharing) and the response window ("within 30 days"). ${dsr.route ? "" : "Also add authenticated `GET /api/user/export` and `DELETE /api/user/account` routes and link them from account settings."}`,
    });
  },
);
