import { GENAI_PACKAGES } from "../../context/patterns";
import { packageScripts, pipelineText, workflows } from "../../context/workflows";
import { defineRule } from "../helpers";
import { EVAL_DEP_RE, EVAL_FILE_RE, EVAL_RUN_RE, llmSites } from "../llm-sites";

const SYS_GENAI_DEP = /openai|anthropic|genai|generative-?ai|langchain|ollama|mistral|cohere|groq|llm/i;

export const ai08NoEvals = defineRule(
  { id: "AI-08", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "AI Features With No Evals", scope: "repo" },
  (ctx, emit) => {
    const deps = [...ctx.dependencies.values()].filter((d) => !d.isDev);
    const genaiDep = deps.find((d) =>
      d.ecosystem === "go" || d.ecosystem === "cargo" ? SYS_GENAI_DEP.test(d.name) : GENAI_PACKAGES.test(d.name.replace(/^pypi:/, "").toLowerCase()),
    );
    const site = llmSites(ctx)[0];
    if (!genaiDep && !site) return;
    const evalFiles = ctx.files.all.filter((f) => EVAL_FILE_RE.test(f) && !f.includes("node_modules/"));
    const evalDep = [...ctx.dependencies.values()].find((d) => EVAL_DEP_RE.test(d.name.replace(/^pypi:/, "")));
    const anchor =
      site?.file ??
      genaiDep?.declaredIn ??
      ctx.files.all.find((f) => /^(?:package\.json|pyproject\.toml|Pipfile|requirements\.txt|go\.mod|Cargo\.toml)$/.test(f)) ??
      "package.json";
    const line = site?.call.line ?? 1;
    const what = site ? `\`${site.call.callee}\` in ${site.file}` : `the \`${genaiDep!.name.replace(/^pypi:/, "")}\` dependency`;
    if (!evalFiles.length && !evalDep) {
      emit({
        file: anchor,
        line,
        evidence: `GenAI in use (${what}); no promptfoo / Braintrust / LangSmith / DeepEval / Inspect config and no evals/ cases`,
        impact:
          "Nothing checks that the AI feature still gives acceptable answers. A prompt tweak, a model alias moving to a new snapshot or a provider switch can silently break quality, safety or JSON format, and you find out from users.",
        agentRemediationPrompt:
          "Add an eval suite: `promptfooconfig.yaml` at the repo root with 10–20 representative prompts from real usage and assertions (`contains`, `is-json`, `llm-rubric`, a refusal case and a prompt-injection case), plus `npx promptfoo@latest eval` as a CI job on pull requests that touch prompts or model ids.",
      });
      return;
    }
    // Evals exist but nothing runs them (only judged when the repo has CI at all; CI-02 covers no-CI).
    if (!workflows(ctx).length) return;
    const pipe = pipelineText(ctx);
    const evalScripts = packageScripts(ctx).filter((s) => EVAL_RUN_RE.test(s.cmd));
    if (EVAL_RUN_RE.test(pipe) || evalScripts.some((s) => new RegExp(`\\brun\\s+${s.name.replace(/[^\w-]/g, "\\$&")}\\b`).test(pipe))) return;
    emit({
      file: evalFiles[0] ?? anchor,
      line: 1,
      evidence: `eval suite present (${evalFiles[0] ?? evalDep!.name}) but no CI workflow or hook runs it`,
      impact: "The eval suite exists but no pipeline runs it, so model and prompt changes ship without it and it drifts out of date.",
      agentRemediationPrompt: `Run the evals in CI: add a job to your workflow that runs on pull requests touching prompts, model ids or ${evalFiles[0] ?? "the eval config"} (\`npx promptfoo@latest eval --fail-on-error\`, \`braintrust eval\`, \`deepeval test run\` or \`inspect eval\`) and fails the check on regressions.`,
    });
  },
);
