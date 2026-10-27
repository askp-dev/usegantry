import type { CodeIndex } from "../../context/code-index";
import { defineRule, routeBody } from "../helpers";

const AXIOS_CONFIG_ARG: Record<string, number> = { get: 1, delete: 1, head: 1, options: 1, post: 2, put: 2, patch: 2, request: 0 };
/** SDK constructors that accept a `timeout` option, and which argument holds it. */
const SDK_CTOR = /\bnew\s+(?:OpenAI|AzureOpenAI|Anthropic|AnthropicBedrock|Stripe|Groq)/;
const PY_SDK_CTOR = /(?<![\w.])(?:Async)?(?:OpenAI|AzureOpenAI|Anthropic|Groq)/;
const SERVER_CODE = /\.(?:[cm]?[jt]s|py)$/;

/** True when the object literal at [a,b) has one of `keys` (or a spread we can't see through). */
function objHas(ci: CodeIndex, a: number, keys: RegExp): boolean {
  if (ci.masked[a] !== "{") return true; // a variable or call: assume it's configured
  return ci.objectEntries(a).some((e) => e.spread || keys.test(e.key));
}

export const ops10OutboundTimeouts = defineRule(
  { id: "OPS-10", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "Outbound Calls Without Timeouts" },
  (ctx, emit) => {
    const report = (ci: CodeIndex, file: string, pos: number, what: string, fix: string) => {
      const line = ci.lineOf(pos);
      emit({
        file,
        line,
        evidence: `${ci.snippet(pos)} (${what})`,
        impact:
          "Without a timeout one slow or hung vendor holds the request open until the platform kills it, piling up connections and exhausting the pool or function concurrency for every other user.",
        agentRemediationPrompt: `In ${file}:${line}, ${fix}`,
      });
    };

    // Raw HTTP calls inside request handlers.
    for (const r of ctx.routes) {
      if (r.language === "go" || r.language === "rust") continue;
      const { ci, a, b } = routeBody(ctx, r);
      const body = ci.slice(a, b, "masked");
      if (ci.lang === "py") {
        if (!/\b(?:requests|httpx)\./.test(body)) continue;
        for (const c of ci.calls(/(?<![\w.])(?:requests|httpx)\.(?:get|post|put|patch|delete|head|request)/, a, b))
          if (!/\btimeout\s*=/.test(ci.slice(c.openParen, c.closeParen, "noComments")))
            report(ci, r.file, c.start, `${c.callee}() with no timeout=`, `pass \`timeout=10\` (seconds) to \`${c.callee}(...)\`.`);
        continue;
      }
      if (/(?<![\w$.])fetch\b|globalThis\.fetch/.test(body))
        for (const c of ci.calls(/(?<![\w$.])(?:globalThis\.)?fetch/, a, b)) {
          const args = ci.args(c);
          if (args.length >= 2 && objHas(ci, args[1][0], /^signal$/)) continue;
          report(
            ci,
            r.file,
            c.start,
            "fetch() with no AbortSignal",
            "pass a deadline to fetch: `fetch(url, { ...init, signal: AbortSignal.timeout(10_000) })`.",
          );
        }
      if (/\baxios\b/.test(body) && !/axios\.defaults\.timeout\s*=/.test(ci.masked))
        for (const c of ci.calls(/(?<![\w$.])axios(?:\.(?:get|delete|head|options|post|put|patch|request))?/, a, b)) {
          const method = c.callee.split(".")[1];
          const args = ci.args(c);
          const at = method ? AXIOS_CONFIG_ARG[method] : args.length > 1 ? 1 : 0;
          if (args[at] && objHas(ci, args[at][0], /^(?:timeout|signal)$/)) continue;
          report(
            ci,
            r.file,
            c.start,
            `${c.callee}() with no timeout`,
            `add \`timeout: 10_000\` to the config of \`${c.callee}(...)\` (or create one \`axios.create({ timeout: 10_000 })\` instance and use it everywhere).`,
          );
        }
    }

    // SDK clients built without a timeout (OpenAI defaults to 10 minutes, Stripe to 80 s).
    const front = new Set(ctx.files.frontendComponents);
    for (const file of ctx.files.all) {
      if (!SERVER_CODE.test(file) || front.has(file)) continue;
      const ci = ctx.getCode(file);
      if (ci.lang === "py") {
        if (!/\b(?:Async)?(?:OpenAI|Anthropic|Groq)\s*\(/.test(ci.masked) || !/^\s*(?:from|import)\s+(?:openai|anthropic|groq)\b/m.test(ci.masked)) continue;
        for (const c of ci.calls(PY_SDK_CTOR))
          if (!/\btimeout\s*=/.test(ci.slice(c.openParen, c.closeParen, "noComments")))
            report(ci, file, c.start, `${c.callee}() client with no timeout`, `pass \`timeout=30.0, max_retries=2\` to \`${c.callee}(...)\`.`);
        continue;
      }
      if (!SDK_CTOR.test(ci.masked)) continue;
      for (const c of ci.calls(SDK_CTOR)) {
        const name = c.callee.replace(/^new\s+/, "");
        const args = ci.args(c);
        const opts = args[name === "Stripe" ? 1 : 0];
        if (opts && objHas(ci, opts[0], /^timeout$/)) continue;
        report(
          ci,
          file,
          c.start,
          `${name} client with no timeout`,
          name === "Stripe"
            ? "pass client options with a deadline: `new Stripe(key, { timeout: 10_000, maxNetworkRetries: 2 })`."
            : `pass a deadline to the client: \`new ${name}({ ...opts, timeout: 30_000, maxRetries: 2 })\`.`,
        );
      }
    }
  },
);
