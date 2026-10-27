import { pipelineText } from "../../context/workflows";
import { attestExample, readAttestation } from "../attest-helpers";
import { defineRule } from "../helpers";

const SCANNER = /\b(?:gitleaks|trufflehog|trufflesecurity|detect-secrets|ggshield|gitguardian|secretlint|gantry\s+scan|usegantry\/(?:action|cli))\b/i;

export const ci01SecretScanning = defineRule(
  { id: "CI-01", pillar: "SECURITY", severity: "MEDIUM", title: "No Secret Scanning in CI or Pre-commit", scope: "repo" },
  (ctx, emit) => {
    if (!ctx.files.all.length || SCANNER.test(pipelineText(ctx))) return;
    // GitHub push protection blocks secrets server-side, but only an attested answer proves it's on.
    const att = readAttestation(ctx, "pushProtection");
    if (att.status === "ok") return;
    const file = ctx.files.all.find((f) => /^\.github\/workflows\//.test(f)) ?? (ctx.hasFile("package.json") ? "package.json" : ctx.files.all[0]);
    emit({
      file,
      line: 1,
      evidence: `no gitleaks, trufflehog, detect-secrets, ggshield or \`gantry scan\` step in workflows, .pre-commit-config.yaml, husky or lefthook; ${att.evidence}`,
      impact:
        "Nothing stops the next API key from being committed. Once pushed it lives in every clone and fork, and bots scrape public pushes for keys within minutes.",
      agentRemediationPrompt: `Add a secret-scanning gate: a CI job in \`.github/workflows/ci.yml\` that runs \`gitleaks/gitleaks-action\` (pinned to a commit SHA) with \`fetch-depth: 0\` on push and pull_request, plus a pre-commit hook (\`.pre-commit-config.yaml\` with the gitleaks hook, or \`gantry init --pre-commit\`). If GitHub push protection is on for this repo, record it in gantry.config.json: ${attestExample("pushProtection", true)}.`,
    });
  },
);
