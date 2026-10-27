import { AUTH_ASSERTION_RE } from "../../context/patterns";
import { defineRule, isWebhookRoute, MUTATING_METHODS, routeBody } from "../helpers";
import { ORIGIN_CHECK_RE, sessionFacts } from "../session";

/** The route authenticates with a bearer header, not the cookie. */
const BEARER_RE = /["'`]authorization["'`]|\bBearer\b|\bheaders\.authorization\b|\bHTTPBearer\b|\bOAuth2PasswordBearer\b/i;

export const sec13Csrf = defineRule(
  { id: "SEC-13", pillar: "SECURITY", severity: "HIGH", title: "Cookie-Authenticated Mutation Without CSRF Defense", scope: "repo" },
  (ctx, emit) => {
    const s = sessionFacts(ctx);
    if (!s.libs.length) return;
    const via = s.setters[0] ? `the \`${s.setters[0].name}\` cookie set in ${s.setters[0].file}:${s.setters[0].line}` : s.libs.join(", ");
    for (const r of ctx.routes) {
      // Next server actions get the framework's Origin check; Go/Rust routes have no cookie-session detector yet.
      if (!MUTATING_METHODS.has(r.method) || r.method === "SERVER_ACTION" || r.language === "go" || r.language === "rust") continue;
      if (isWebhookRoute(ctx, r)) continue;
      const { ci, a, b, fn } = routeBody(ctx, r);
      const body = ci.slice(a, b, "masked");
      const text = ci.slice(a, b, "noComments");
      const decorators = fn?.decorators?.join(" ") ?? "";
      const exempt = /csrf_exempt/.test(decorators);
      if (s.defense && !exempt) continue;
      if (!exempt && !(r.hasAuthGuard || AUTH_ASSERTION_RE.test(body) || /cookies\s*\(\s*\)\s*\)?\s*\.get\b|\.cookies\s*\.\s*get\b|\.cookies\s*\[/.test(body)))
        continue;
      if (BEARER_RE.test(text) || ORIGIN_CHECK_RE.test(text)) continue;
      const line = ci.lineOf(a);
      emit({
        file: r.file,
        line,
        nodeRef: `route:${r.method} ${r.urlPath}`,
        evidence: `${r.method} ${r.urlPath}: session via ${via}; no CSRF token, Origin check or SameSite=Lax/Strict${exempt ? " (@csrf_exempt)" : ""}`,
        impact: `\`${r.method} ${r.urlPath}\` trusts the session cookie the browser attaches automatically. Any website a signed-in user visits can submit this request on their behalf (cross-site request forgery).`,
        agentRemediationPrompt: s.setters[0]
          ? `In ${s.setters[0].file}:${s.setters[0].line}, set the session cookie with \`{ httpOnly: true, secure: true, sameSite: "lax", path: "/" }\`. In ${r.file}, at the top of \`${r.handlerName ?? r.method}\` (line ${line}), also reject cross-site requests: \`const origin = req.headers.get("origin"); if (origin && new URL(origin).host !== new URL(req.url).host) return new Response("Forbidden", { status: 403 });\`.`
          : `In ${r.file}, at the top of \`${r.handlerName ?? r.method}\` (line ${line}), reject cross-site requests (compare \`req.headers.get("origin")\` with the app's host and return 403), or add a CSRF token middleware (csrf-csrf / @edge-csrf/nextjs; Flask-WTF \`CSRFProtect\`; Django \`CsrfViewMiddleware\` without \`@csrf_exempt\`), and set the session cookie to \`SameSite=Lax\`.`,
      });
    }
  },
);
