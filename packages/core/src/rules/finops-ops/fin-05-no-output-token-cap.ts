import { defineRule } from "../helpers";
import { llmSites, MAX_TOKENS_KEY } from "../llm-sites";

export const fin05NoOutputTokenCap = defineRule(
  { id: "FIN-05", pillar: "FINOPS_OPS", severity: "HIGH", title: "LLM Call With No Output Token Cap" },
  (ctx, emit) => {
    for (const s of llmSites(ctx)) {
      // Options we can't see (a variable from elsewhere, a spread) might carry the cap: don't guess.
      if (!s.optsKnown || s.opts.some((e) => MAX_TOKENS_KEY.test(e.key))) continue;
      const key =
        s.api === "ai-sdk"
          ? "maxOutputTokens: 1024"
          : s.api === "langchain"
            ? "maxTokens: 1024"
            : s.api === "responses"
              ? "max_output_tokens: 1024"
              : "max_tokens: 1024";
      emit({
        file: s.file,
        line: s.call.line,
        evidence: `${s.ci.snippet(s.call.start, { after: 0 })}  // no max_tokens / maxOutputTokens`,
        impact:
          'With no output cap, each request can generate up to the model\'s full output window (16k–128k tokens), and a prompt like "repeat this forever" bills that maximum on every call. Output tokens are the expensive side: 4–5× the input price.',
        agentRemediationPrompt: `In ${s.file}:${s.call.line}, add \`${key}\` (size it to the longest answer the feature needs) to the call options${s.api === "ai-sdk" ? " (AI SDK v4: `maxTokens`)" : ""}.`,
      });
    }
  },
);
