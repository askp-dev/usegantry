import type { CodeIndex } from "../../context/code-index";
import { defineRule, isWebhookRoute } from "../helpers";
import { llmSites } from "../llm-sites";

/** A secondary model or provider chain. */
const FALLBACK_RE =
  /\bfallbacks?\s*[:(]|\bcreateFallback\w*\s*\(|\bwithFallbacks?\s*\(|\bfallbackModels?\b|\bmodels\s*:\s*\[|\bcreateProviderRegistry\b|\bFallbackProvider\b|\brouter\.completion\b|\blitellm\b/i;

/** True when `pos` sits inside a `try { … }` block (between the function start and `pos`) that has a `catch`. */
function insideTry(ci: CodeIndex, from: number, pos: number): boolean {
  for (const m of ci.findAll(/\btry\s*\{/g, "masked", from, pos)) {
    const open = m.index + m[0].length - 1;
    const close = ci.matchClose(open);
    if (close > pos && /^\s*catch\b/.test(ci.masked.slice(close + 1, close + 40))) return true;
  }
  return false;
}

export const ai05NoModelFallback = defineRule(
  { id: "AI-05", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "No Fallback When the Model API Fails" },
  (ctx, emit) => {
    const seen = new Set<string>();
    for (const s of llmSites(ctx)) {
      const r = s.route;
      if (!r || s.api === "langchain" || isWebhookRoute(ctx, r)) continue;
      const key = `${r.file}:${r.line}`;
      if (seen.has(key)) continue;
      if (insideTry(s.ci, r.bodyStart ?? 0, s.call.start)) continue;
      // Streaming calls report provider errors through `onError`, not a throw.
      if (s.opts.some((e) => e.key === "onError")) continue;
      if (FALLBACK_RE.test(s.ci.slice(s.call.openParen, s.call.closeParen, "noComments")) || FALLBACK_RE.test(s.model?.text ?? "")) continue;
      // A wrapper chain declared elsewhere in the file (e.g. `const model = createFallback([...])`).
      if (FALLBACK_RE.test(s.ci.masked) && s.model && !s.model.literal) continue;
      seen.add(key);
      emit({
        file: s.file,
        line: s.call.line,
        evidence: `${s.ci.snippet(s.call.start, { after: 0 })}  // ${r.method} ${r.urlPath}: no try/catch, onError or fallback model`,
        impact: `When the provider returns 429/500 or times out, this ${r.method} ${r.urlPath} handler throws and the user gets a bare 500 (or a stream that never ends). Provider incidents happen several times a month; with no degraded path your feature goes down with them.`,
        agentRemediationPrompt: `In ${s.file}:${s.call.line}, wrap the call in \`try { … } catch (err) { return Response.json({ error: "The assistant is busy, try again shortly." }, { status: 503 }) }\` (streaming: pass \`onError\`), set \`maxRetries: 2\` and \`abortSignal: AbortSignal.timeout(30_000)\`, and add a secondary model (AI SDK custom provider / LiteLLM \`fallbacks\` / OpenRouter \`models: [...]\`) for sustained outages.`,
      });
    }
  },
);
