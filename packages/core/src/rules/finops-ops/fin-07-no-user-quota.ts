import { AUTH_ASSERTION_RE, RATE_LIMIT_RE } from "../../context/patterns";
import { defineRule, routeBody } from "../helpers";
import { llmSites } from "../llm-sites";

/** Metered-compute calls besides text generation: images, audio, video, hosted models. */
const PAID_COMPUTE_RE =
  /\bimages\s*\.\s*(?:generate|edit)\s*\(|\baudio\s*\.\s*\w+\s*\.\s*create\s*\(|\b(?:generateImage|experimental_generateImage|generateSpeech|experimental_generateSpeech|transcribe)\s*\(|\breplicate\s*\.\s*run\s*\(|\bpredictions\s*\.\s*create\s*\(|\btextToSpeech\s*\.\s*\w+\s*\(|\bfal\s*\.\s*(?:run|subscribe)\s*\(/;
/** A credit / quota / plan-limit read. Rate limiters don't count: they slow spend, they don't cap it. */
const QUOTA_RE =
  /\b\w*(?:[cC]redits?|[qQ]uota)\w*\b|\bremaining\w*\b|\bbalance\b|\ballowance\b|\bentitlements?\b|\busage(?:Limit|Count|ThisMonth|Today)?\b|\b(?:plan|monthly|daily|token|spend)_?[Ll]imits?\b|\bspent\w*\b|\bbudget\w*\b|\b(?:check|assert|require|consume|deduct|reserve)(?:Quota|Credits?|Usage|Budget|Allowance)\w*\s*\(|\bsubscriptionItems\b|\bbilling\.meters?\b/;

export const fin07NoUserQuota = defineRule({ id: "FIN-07", pillar: "FINOPS_OPS", severity: "HIGH", title: "No Per-User Quota on Paid Calls" }, (ctx, emit) => {
  const seen = new Set<string>();
  const consider = (file: string, start: number, line: number, snippet: string) => {
    const r = ctx.routes.find((x) => x.file === file && x.bodyStart != null && start >= x.bodyStart && start < x.bodyEnd!);
    if (!r) return;
    const { ci, a, b } = routeBody(ctx, r);
    const body = ci.slice(a, b, "noComments");
    if (!r.hasAuthGuard && !AUTH_ASSERTION_RE.test(body)) return;
    const key = `${r.file}:${r.line}`;
    if (seen.has(key)) return;
    const before = ci
      .slice(a, start, "noComments")
      .replace(new RegExp(RATE_LIMIT_RE.source, "g"), " ")
      .replace(/\b\w*rate\w*\.limit\b|\blimiter\b/gi, " ");
    if (QUOTA_RE.test(before)) return;
    seen.add(key);
    emit({
      file,
      line,
      evidence: `${snippet}  // ${r.method} ${r.urlPath}: authed, no credit/quota/plan-limit read before the paid call`,
      impact:
        "A signed-in user (or a stolen session, or a script on a free account) can call this paid endpoint without limit. Rate limits only slow the spend; with no per-user quota one account can run up your whole provider budget.",
      agentRemediationPrompt: `In ${file}:${line}, read and reserve the caller's allowance before the call: \`const r = await db.user.updateMany({ where: { id: user.id, credits: { gte: cost } }, data: { credits: { decrement: cost } } }); if (r.count === 0) return new Response("Quota exceeded", { status: 402 })\` (or check the plan's monthly token limit against the \`llm_usage\` total), then refund on failure.`,
    });
  };
  for (const s of llmSites(ctx)) if (s.api !== "langchain") consider(s.file, s.call.start, s.call.line, s.ci.snippet(s.call.start, { after: 0 }));
  for (const r of ctx.routes) {
    if (r.bodyStart == null || r.language === "go" || r.language === "rust" || r.language === "py") continue;
    const { ci, a, b } = routeBody(ctx, r);
    for (const m of ci.findAll(new RegExp(PAID_COMPUTE_RE.source, "g"), "masked", a, b))
      consider(r.file, m.index, ci.lineOf(m.index), ci.snippet(m.index, { after: 0 }));
  }
});
