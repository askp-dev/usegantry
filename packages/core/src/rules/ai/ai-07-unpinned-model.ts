import { DB_MUTATION_RE } from "../../context/patterns";
import { defineRule } from "../helpers";
import { isModelAlias, llmSites, MODEL_ALIASES_VERSION } from "../llm-sites";

/** An env-sourced model id with a default or an allowlist check. */
const MODEL_GUARD_RE = /\?\?|\|\||\bz\.enum\b|\.includes\s*\(|\.has\s*\(|\bALLOWED_MODELS?\b|\bSUPPORTED_MODELS?\b|\bassertModel\w*\s*\(|\bparseModel\w*\s*\(/;
const PROMPT_VERSION_RE =
  /\bprompt_?[Vv]ersion\b|\bprompt_?[Ii]d\b|\bprompt_?[Hh]ash\b|\bpromptRef\b|\bprompt_?[Rr]evision\b|\bpromptSha\b|\blangfuse\b|\bpromptlayer\b|\bgetPrompt\s*\(|\bpull_prompt\b|\bhub\.pull\s*\(/;

export const ai07UnpinnedModel = defineRule(
  { id: "AI-07", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "Unpinned Model or Untracked Prompt Version" },
  (ctx, emit) => {
    for (const s of llmSites(ctx)) {
      const { ci, model } = s;
      const issues: string[] = [];
      let fix = "";
      if (model?.literal && isModelAlias(model.literal)) {
        issues.push(`model \`${model.literal}\` is a moving alias`);
        fix = `pin a dated snapshot (e.g. \`gpt-4o-2024-11-20\`, \`claude-sonnet-4-5-20250929\`) in one config constant and change it only behind an eval run`;
      } else if (model?.env) {
        const at = ci.text.indexOf(model.env);
        const around = `${model.text}\n${at >= 0 ? ci.slice(Math.max(0, at - 120), at + 160, "noComments") : ""}`;
        if (!MODEL_GUARD_RE.test(around)) {
          issues.push(`model read from \`${model.env}\` with no default or allowlist`);
          fix = `validate the env value against an allowlist of pinned ids (\`z.enum(["gpt-4o-2024-11-20", …]).parse(process.env.${model.env})\`) and fail at boot when it's unset`;
        }
      }
      // Inline prompts whose outputs are persisted with no record of which prompt made them.
      if (s.route && s.fn && /^\s*["'`]/.test(s.system ?? "")) {
        const body = ci.slice(s.fn.bodyStart, s.fn.bodyEnd, "masked");
        if (DB_MUTATION_RE.test(body) && !PROMPT_VERSION_RE.test(ci.noComments)) {
          issues.push("inline system prompt; stored output has no prompt version");
          fix += `${fix ? "; also " : ""}move the system prompt to a versioned constant/file (\`PROMPT_V3 = { id: "support-v3", text }\`) and store \`promptVersion\` and \`model\` next to every output you persist`;
        }
      }
      if (!issues.length) continue;
      emit({
        file: s.file,
        line: s.call.line,
        evidence: `${ci.snippet(s.call.start, { after: 0 })}  // ${issues.join("; ")}`,
        impact: `${issues.join("; ")}. Providers repoint aliases to new snapshots without notice, so output format, refusals, cost and quality can change overnight with no deploy on your side, and you can't trace a bad answer back to the model and prompt that produced it. (Alias table ${MODEL_ALIASES_VERSION}.)`,
        agentRemediationPrompt: `In ${s.file}:${s.call.line}, ${fix}.`,
      });
    }
  },
);
