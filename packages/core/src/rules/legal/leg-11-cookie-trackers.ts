import { defineRule } from "../helpers";
import { cookieText, privacyPolicy, trackers } from "./legal-facts";

export const leg11CookieTrackers = defineRule(
  { id: "LEG-11", pillar: "LEGAL", severity: "MEDIUM", title: "Cookie Policy Doesn't List the Trackers in Use", scope: "repo" },
  (ctx, emit) => {
    const found = trackers(ctx);
    if (!found.length) return;
    const cookies = cookieText(ctx);
    const lower = cookies?.text.toLowerCase() ?? "";
    const where = cookies ? `the cookie section of ${cookies.file}` : `${privacyPolicy(ctx)?.file ?? "the privacy policy"} (no cookie section)`;
    for (const t of found) {
      if (t.aliases.some((a) => lower.includes(a))) continue;
      emit({
        file: t.file,
        line: t.line,
        evidence: `${t.evidence}  // ${t.name} is not listed in ${where}`,
        impact: `${t.name} sets cookies or reads device identifiers, but ${where} doesn't name it. ePrivacy (PECR/TTDSG) and CCPA require naming each tracker and its purpose before consent; undisclosed trackers are the most common cookie-banner enforcement case.`,
        agentRemediationPrompt: `Run \`gantry legal --sync\` to add the generated COOKIES block (each tracker, purpose, provider and whether it needs consent) to ${cookies?.file ?? privacyPolicy(ctx)?.file ?? `${ctx.config.legalDir}/privacy-policy.md`}, and keep ${t.name} behind the consent gate (PRIV-04).`,
      });
    }
  },
);
