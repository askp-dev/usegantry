import { CLAIM_RULES, POLICY_CLAIMS } from "../../compilers/claims";
import { definePostRule, lineAt } from "../helpers";

/** Where public promises live: legal docs, policy/security/trust pages, the landing page, SECURITY.md. */
const CLAIM_PAGE =
  /(^|\/)(?:src\/)?(?:app|pages|routes)\/(?:\([\w-]+\)\/)?(?:privacy|privacy-policy|terms|security|trust|legal|pricing)(?:\/(?:page|\+page|index)\.\w+|\.(?:tsx|jsx|mdx|md|svelte|vue|astro|html))$|(^|\/)(?:src\/)?app\/(?:\([\w-]+\)\/)?page\.[tj]sx$|^SECURITY\.md$|(^|\/)(?:public|static)\/(?:security|trust)\.html$/;

export const leg12ContradictedClaims = definePostRule(
  { id: "LEG-12", pillar: "LEGAL", severity: "HIGH", title: "Policy Security Claims Contradicted by Code", scope: "repo", after: CLAIM_RULES },
  (ctx, emit, prior) => {
    const files = [...new Set([...ctx.files.legalDocs, ...ctx.files.all.filter((f) => CLAIM_PAGE.test(f))])];
    for (const claim of POLICY_CLAIMS) {
      let hit: { file: string; text: string; at: number } | null = null;
      for (const file of files) {
        const text = ctx.getText(file);
        const m = claim.re.exec(text);
        if (m) {
          hit = { file, text, at: m.index };
          break;
        }
      }
      if (!hit) continue;
      const against = claim.contradictions(ctx, prior);
      if (!against.length) continue;
      const line = lineAt(hit.text, hit.at);
      const shown = against.slice(0, 5).join("; ") + (against.length > 5 ? `; +${against.length - 5} more` : "");
      emit({
        file: hit.file,
        line,
        evidence: `"${hit.text.split("\n")[line - 1].trim().slice(0, 200)}" vs ${shown}`,
        impact: `The policy says ${claim.label}, but the code doesn't back it up. A public security promise the product breaks is a deceptive practice (FTC Act §5, state UDAP laws, GDPR Art. 5(1)(a)), and after a breach it turns a security incident into a misrepresentation claim.`,
        agentRemediationPrompt: `Either fix what contradicts "${claim.label}" (${against[0]}${against.length > 1 ? ", and the rest listed in the evidence" : ""}) or reword ${hit.file}:${line} to describe only what the code actually does. Re-run \`gantry scan\` to confirm LEG-12 clears.`,
      });
    }
  },
);
