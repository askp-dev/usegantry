import { defineRule, isWebhookRoute, routeBody } from "../helpers";
import { llmSites, MODERATION_RE } from "../llm-sites";

/** Output written somewhere other users read it: public/shared tables, galleries, comments, public buckets. */
const SHARED_WRITE_RE =
  /\b(?:posts?|comments?|galler(?:y|ies)|shares?|shared\w*|public\w*|feeds?|showcase|community|reviews?|messages?Board|threads?)\b\s*\.\s*(?:create|insert|upsert|createMany)\s*\(|\.from\(\s*["'`](?:posts?|comments?|galler(?:y|ies)|shares?|shared_\w+|public_\w+|feeds?|showcase|community|reviews?|threads?)["'`]\s*\)\s*\.\s*(?:insert|upsert)|\b(?:isPublic|is_public|public|visibility)\s*:\s*(?:true|["'`]public["'`])|ACL\s*:\s*["'`]public-read|\.storage\.from\(\s*["'`]public/;

export const ai02NoModeration = defineRule(
  { id: "AI-02", pillar: "SECURITY", severity: "MEDIUM", title: "Public Generation With No Moderation Layer" },
  (ctx, emit) => {
    const seen = new Set<string>();
    for (const s of llmSites(ctx)) {
      const r = s.route;
      if (!r || r.method === "GET" || isWebhookRoute(ctx, r) || /\/(?:cron|internal|admin)\b/.test(r.urlPath)) continue;
      const key = `${r.file}:${r.line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // A moderation call in the file, or a helper in the handler whose name says it moderates.
      if (MODERATION_RE.test(s.ci.noComments)) continue;
      const { ci, a, b } = routeBody(ctx, r);
      const body = ci.slice(a, b, "noComments");
      const shared = SHARED_WRITE_RE.exec(body);
      const where = shared ? ` Its output is written where other users see it (\`${shared[0].trim()}\`).` : "";
      emit({
        file: s.file,
        line: s.call.line,
        severity: shared ? "HIGH" : "MEDIUM",
        evidence: `${ci.snippet(s.call.start, { after: 0 })}  // ${r.method} ${r.urlPath}: no moderation or guardrail call${shared ? ", output is shared" : ""}`,
        impact: `This user-facing generation endpoint sends prompts to the model and returns its output with no input or output moderation.${where} Abusive, sexual or self-harm content reaches users under your brand, and repeated violations can get your provider account suspended.`,
        agentRemediationPrompt: `In ${s.file}:${s.call.line}, moderate before and after generation: \`const mod = await openai.moderations.create({ model: "omni-moderation-latest", input: prompt }); if (mod.results[0].flagged) return new Response("Content not allowed", { status: 400 })\`, and run the model's output through the same check${shared ? " before it is written to the shared table" : ""} (or use Llama Guard / Bedrock Guardrails / Azure Content Safety).`,
      });
    }
  },
);
