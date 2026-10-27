import { AUTH_ASSERTION_RE, DB_MUTATION_RE } from "../../context/patterns";
import { defineRule, routeBody } from "../helpers";
import { llmSites } from "../llm-sites";

/** Reads of the provider's usage numbers. */
const USAGE_RE = /\.usage\b|\busage\s*[,})]|\b(?:prompt|completion|input|output|total)_?[tT]okens\b|\bonFinish\b/;
const OWNER_RE = /\b(?:userId|user_id|orgId|org_id|organizationId|tenantId|tenant_id|accountId|account_id|teamId|team_id)\b|\buser\.id\b|\bsession\.user\b/;
/** Gateways that tag spend per user. */
const GATEWAY_RE = /helicone|Helicone-User-Id|litellm|portkey|x-portkey|gateway\.ai\.cloudflare\.com|cf-aig-metadata|openrouter\.ai\/api.*\buser\b/i;

export const fin06NoTokenAttribution = defineRule(
  { id: "FIN-06", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "No Per-User Token and Cost Attribution" },
  (ctx, emit) => {
    const gateway = ctx.files.all.some((f) => /\.(?:[cm]?[jt]s|env\w*|ya?ml|toml)$/.test(f) && !f.includes("node_modules/") && GATEWAY_RE.test(ctx.getText(f)));
    if (gateway) return;
    const seen = new Set<string>();
    for (const s of llmSites(ctx)) {
      const r = s.route;
      if (!r) continue;
      const { ci, a, b } = routeBody(ctx, r);
      const body = ci.slice(a, b, "noComments");
      if (!r.hasAuthGuard && !AUTH_ASSERTION_RE.test(body)) continue;
      const key = `${r.file}:${r.line}`;
      if (seen.has(key)) continue;
      // Passed to the provider: OpenAI `user` / `safety_identifier`, Anthropic `metadata.user_id`, AI SDK `providerOptions…user`.
      const call = ci.slice(s.call.openParen, s.call.closeParen, "noComments");
      if (
        s.opts.some((e) => /^(?:user|safety_identifier|metadata|providerOptions|headers)$/.test(e.key)) &&
        /\buser\b|user_id|safety_identifier|User-Id/i.test(call)
      )
        continue;
      // Stored: usage read and a DB write carrying an owner id in the same handler.
      if (USAGE_RE.test(body) && DB_MUTATION_RE.test(body) && OWNER_RE.test(body)) continue;
      seen.add(key);
      emit({
        file: s.file,
        line: s.call.line,
        evidence: `${s.ci.snippet(s.call.start, { after: 0 })}  // ${r.method} ${r.urlPath}: usage not stored per user, no \`user\` passed, no gateway`,
        impact:
          "LLM spend from this signed-in route can't be tied to the user or org that caused it. When the bill spikes you can't find the account responsible, enforce fair use, or price plans from real cost per customer.",
        agentRemediationPrompt: `In ${s.file}:${s.call.line}, record usage per caller: after the call (AI SDK: in \`onFinish({ usage })\`), insert \`{ userId: user.id, model, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }\` into an \`llm_usage\` table, and pass the user id to the provider (\`user: user.id\` for OpenAI, \`metadata: { user_id }\` for Anthropic) or route through a gateway that tags users (Helicone, LiteLLM, Portkey).`,
      });
    }
  },
);
