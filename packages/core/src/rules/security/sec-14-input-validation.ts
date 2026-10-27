import { WEBHOOK_VERIFY_RE } from "../../context/patterns";
import { defineRule, isWebhookRoute, routeBody } from "../helpers";
import { type SinkClass, taintFlows } from "../taint";

const HIGH_SINKS = new Set<SinkClass>(["db", "fs", "shell", "fetch"]);
const SINK_LABEL: Record<SinkClass, string> = {
  db: "a database write",
  fs: "the filesystem",
  shell: "a shell command",
  fetch: "an outbound request",
  html: "raw HTML",
  redirect: "a redirect",
};

export const sec14InputValidation = defineRule(
  { id: "SEC-14", pillar: "SECURITY", severity: "MEDIUM", title: "Request Input Reaches a Sink Without Schema Validation" },
  (ctx, emit) => {
    for (const r of ctx.routes) {
      if (r.language === "go" || r.language === "rust" || isWebhookRoute(ctx, r)) continue;
      const { ci, a, b, fn } = routeBody(ctx, r);
      if (WEBHOOK_VERIFY_RE.test(ci.slice(a, b, "masked"))) continue;
      // Pydantic models / NestJS DTOs validate in the signature.
      const params = fn ? ci.slice(fn.paramsStart, fn.paramsEnd + 1, "noComments") : "";
      if (/:\s*[A-Z]\w*(?:Dto|DTO|Input|Body|Schema|Model|Request)\b/.test(params) && !/:\s*(?:Next)?Request\b/.test(params)) continue;
      // A server action's FormData argument is posted by the client.
      const seed = r.method === "SERVER_ACTION" && fn ? (params.match(/([A-Za-z_$][\w$]*)\s*:\s*FormData\b/) ?? []).slice(1) : [];
      const flows = taintFlows(ci, a, b, { seed });
      if (!flows.length) continue;
      for (const flow of flows) {
        const high = HIGH_SINKS.has(flow.sink);
        const line = ci.lineOf(flow.at);
        const name = r.handlerName ?? r.method;
        emit({
          file: r.file,
          line,
          severity: high ? "HIGH" : "MEDIUM",
          nodeRef: `route:${r.method} ${r.urlPath}`,
          evidence: `${r.method === "SERVER_ACTION" ? `server action ${name}()` : `${r.method} ${r.urlPath}`}: \`${flow.expr}\` reaches ${SINK_LABEL[flow.sink]} unvalidated\n${ci.snippet(flow.at, { after: 0 })}`,
          impact: `Client-controlled \`${flow.expr}\` flows into ${SINK_LABEL[flow.sink]} with no schema check, so any field, type or size the attacker sends is used as-is${high ? " (extra columns, path segments, shell arguments or internal URLs)" : ""}.`,
          agentRemediationPrompt: `In ${r.file}, in \`${name}\` before line ${line}, define a schema (e.g. \`const Body = z.object({ title: z.string().max(200) })\`) and replace the raw input with \`const input = Body.parse(await req.json())\`; pass only \`input\` fields to the sink.`,
        });
      }
    }
  },
);
