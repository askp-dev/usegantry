import { isDeployStep, upstreamJobs, workflows } from "../../context/workflows";
import { isDeployableApp, opsAnchor } from "../finops-ops/ops-helpers";
import { defineRule } from "../helpers";

const E2E_CONFIG = /(?:^|\/)(?:playwright|cypress)\.config\.[cm]?[jt]s$|(?:^|\/)cypress\.json$/;
const HITS_APP = /\bcurl\b|\bwget\b|\bhttpie?\b|playwright\s+test|cypress\s+run|\/api\/health|\/healthz?\b|\bsmoke\b|lighthouse|checkly/i;

export const ci04SmokeTest = defineRule(
  { id: "CI-04", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "No Post-Deploy Smoke Test", scope: "repo" },
  (ctx, emit) => {
    if (!isDeployableApp(ctx) || ctx.files.all.some((f) => E2E_CONFIG.test(f) && !f.includes("node_modules/"))) return;
    for (const wf of workflows(ctx)) {
      // Vercel/Netlify report each deploy as a `deployment_status` event.
      if (wf.triggers.has("deployment_status") && wf.jobs.some((j) => j.steps.some((s) => s.run && HITS_APP.test(s.run)))) return;
      for (const job of wf.jobs) {
        const at = job.steps.findIndex(isDeployStep);
        if (at >= 0 && job.steps.slice(at + 1).some((s) => s.run && HITS_APP.test(s.run))) return;
        const afterDeploy = upstreamJobs(wf, job).some((j) => j.steps.some(isDeployStep));
        if (afterDeploy && job.steps.some((s) => (s.run && HITS_APP.test(s.run)) || /playwright|cypress/i.test(s.uses ?? ""))) return;
      }
    }
    emit({
      file: opsAnchor(ctx),
      line: 1,
      evidence: "no Playwright/Cypress config and no workflow step after deploy that hits the deployed URL or /api/health",
      impact: "A release that builds but can't serve (a missing env var, a crashed server, a broken login page) stays live until a user complains.",
      agentRemediationPrompt:
        'Add a smoke check that runs after every deploy: a workflow on `deployment_status` (Vercel/Netlify) or a job with `needs: deploy` that runs `curl -fsS --retry 5 "$DEPLOY_URL/api/health"` and a short Playwright test (`npx playwright test tests/smoke.spec.ts`, config in `playwright.config.ts`) that loads the home page and the login page, failing the run if either breaks.',
    });
  },
);
