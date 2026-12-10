import { isBuildStep, isDeployStep, isTestStep, upstreamJobs, workflows } from "../../context/workflows";
import { deployFile } from "../finops-ops/ops-helpers";
import { defineRule } from "../helpers";

const MAIN = /^(?:main|master|production|prod|release)$/;

export const ci02CiGate = defineRule(
  { id: "CI-02", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "Deploys Without a CI Gate", scope: "repo" },
  (ctx, emit) => {
    const target = deployFile(ctx);
    const wfs = workflows(ctx);
    // HIGH: a workflow that ships on push to main with no test/typecheck before the deploy step.
    for (const wf of wfs) {
      if (!wf.triggers.has("push") || (wf.pushBranches.length && !wf.pushBranches.some((b) => MAIN.test(b) || b === "*" || b === "**"))) continue;
      for (const job of wf.jobs) {
        // `if: github.event_name == 'pull_request…'` jobs never run on push.
        if (/event_name\s*==\s*["'](?!push)/.test(job.if ?? "")) continue;
        const at = job.steps.findIndex(isDeployStep);
        if (at < 0) continue;
        const gated = job.steps.slice(0, at).some(isTestStep) || upstreamJobs(wf, job).some((j) => j.steps.some(isTestStep));
        if (gated) continue;
        const step = job.steps[at];
        emit({
          file: wf.file,
          line: step.line,
          severity: "HIGH",
          evidence: `job \`${job.id}\` deploys on push (\`${(step.run ?? step.uses ?? "").split("\n")[0].trim()}\`) with no test or typecheck job before it`,
          impact: "Every push to main goes straight to production, so a broken build, a failing test or a type error ships to users before anyone sees it.",
          agentRemediationPrompt: `In ${wf.file}, add a \`test\` job that runs install, typecheck and tests (e.g. \`npm ci && npm run typecheck && npm test\`), and add \`needs: test\` to job \`${job.id}\` so the deploy only runs when it passes.`,
        });
      }
    }
    if (!target) return;
    const gate = wfs.some(
      (wf) =>
        ["push", "pull_request", "merge_request"].some((t) => wf.triggers.has(t)) && wf.jobs.some((j) => j.steps.some((s) => isTestStep(s) || isBuildStep(s))),
    );
    if (gate) return;
    emit({
      file: target,
      line: 1,
      evidence: `${target} deploys this app, but no CI workflow on push/pull_request runs build, typecheck or tests${wfs.length ? "" : " (no .github/workflows or .gitlab-ci.yml)"}`,
      impact: "The platform builds whatever lands on main. Nothing checks a pull request first, so regressions are found by users in production.",
      agentRemediationPrompt:
        "Create `.github/workflows/ci.yml` triggered on `pull_request` and `push` to main with one job that runs `npm ci`, `npm run typecheck` (or `tsc --noEmit`), `npm test` and `npm run build`, and make it a required status check in the branch protection for main.",
    });
  },
);
