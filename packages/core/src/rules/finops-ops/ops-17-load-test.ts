import { pipelineText } from "../../context/workflows";
import { defineRule, isPaidVendor } from "../helpers";
import { isDeployableApp, opsAnchor } from "./ops-helpers";

const LOAD_DEP = /^(?:k6|@grafana\/k6\w*|artillery(?:-\w+)?|autocannon|loadtest|pypi:locust)$/;
const LOAD_FILE =
  /(?:^|\/)locustfile\.py$|\.k6\.[jt]s$|(?:^|\/)(?:artillery|load-?test)[\w.-]*\.ya?ml$|(?:^|\/)(?:load|perf|k6|stress)(?:-?tests?)?\/[^/]+\.(?:[jt]s|ya?ml|py)$/i;
const LOAD_RUN = /\bk6\s+run\b|grafana\/(?:k6-action|run-k6-action|setup-k6-action)|\bartillery\s+(?:run|quick)\b|\blocust\b|\bautocannon\b/;
const UPLOAD = /\.formData\s*\(|\bmulter\b|\bUploadFile\b|\bbusboy\b|\bformidable\b|createPresignedPost|getSignedUrl/;

export const ops17LoadTest = defineRule(
  { id: "OPS-17", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "No Load Test for Hot or Paid Paths", scope: "repo" },
  (ctx, emit) => {
    if (!isDeployableApp(ctx)) return;
    const hot = ctx.routes.find((r) => r.externalSdksCalled.some(isPaidVendor)) ?? ctx.routes.find((r) => UPLOAD.test(ctx.getText(r.file)));
    const why = hot ? `${hot.method} ${hot.urlPath}` : ctx.stack.genAi ? "LLM calls" : ctx.stack.stripe ? "payments" : undefined;
    if (!why) return;
    if ([...ctx.dependencies.values()].some((d) => LOAD_DEP.test(d.name))) return;
    if (
      ctx.files.all.some(
        (f) => !f.includes("node_modules/") && (LOAD_FILE.test(f) || (/\.[jt]s$/.test(f) && /from\s+["']k6(?:\/http)?["']/.test(ctx.getText(f)))),
      )
    )
      return;
    if (LOAD_RUN.test(pipelineText(ctx))) return;
    emit({
      file: hot?.file ?? opsAnchor(ctx),
      line: hot?.line ?? 1,
      evidence: `hot/paid path (${why}) with no k6, Artillery, Locust or autocannon script and no load-test workflow`,
      impact:
        "Nobody knows what happens at 50 concurrent users: connection pools run out, LLM rate limits cascade into 500s, and a launch-day spike turns into an outage or a surprise bill.",
      agentRemediationPrompt: `Add a load test for ${why}: e.g. \`load/${(hot?.urlPath.split("/").filter(Boolean).pop() ?? "app").replace(/\W/g, "")}.k6.js\` using \`k6/http\` with a ramp to your expected peak (\`stages: [{ duration: "1m", target: 50 }]\`) and thresholds (\`http_req_failed: ["rate<0.01"]\`, \`http_req_duration: ["p(95)<2000"]\`) against a staging URL with LLM/payment calls stubbed, run from a manual \`workflow_dispatch\` job (\`grafana/run-k6-action\` pinned to a SHA).`,
    });
  },
);
