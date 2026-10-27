import { RATE_LIMIT_RE } from "../../context/patterns";
import { defineRule, routeBody } from "../helpers";
import { routeClasses } from "../route-class";

/** The handler hands the credential check to a hosted auth provider, which throttles it. */
const HOSTED_AUTH_RE =
  /\bsupabase\w*\s*\.\s*auth\s*\.|\bclerkClient\b|@clerk\/|\bauth0\b|\bAuth0\w*\(|\bCognitoIdentityProvider\w*|\bInitiateAuthCommand\b|\bAmplify\b|\bfirebase\/auth\b|\bsignInWithEmailAndPassword\s*\(|\bstytch\w*\.|\bworkos\.userManagement\./i;

export const sec15AuthThrottling = defineRule(
  { id: "SEC-15", pillar: "SECURITY", severity: "HIGH", title: "Auth Endpoint Without Brute-Force Throttling", scope: "repo" },
  (ctx, emit) => {
    const middleware = ctx.files.all
      .filter((f) => /(?:^|\/)(?:src\/)?middleware\.[tj]s$|(?:^|\/)hooks\.server\.[tj]s$/.test(f))
      .map((f) => ctx.getCode(f).masked)
      .join("\n");
    if (RATE_LIMIT_RE.test(middleware)) return;
    for (const r of ctx.routes) {
      if (r.method === "GET" || r.language === "go" || r.language === "rust") continue;
      if (!routeClasses(ctx, r).has("auth-flow")) continue;
      // NextAuth's own catch-all is the provider's endpoint, not app code.
      if (/\[\.\.\.nextauth\]|\[\.\.\.all\]/.test(r.urlPath)) continue;
      const { ci, a, b } = routeBody(ctx, r);
      const body = ci.slice(a, b, "masked");
      if (r.hasRateLimit || RATE_LIMIT_RE.test(ci.masked) || HOSTED_AUTH_RE.test(ci.slice(a, b, "noComments"))) continue;
      const name = r.handlerName ?? r.method;
      const line = ci.lineOf(a);
      emit({
        file: r.file,
        line,
        nodeRef: `route:${r.method} ${r.urlPath}`,
        evidence: `${r.method === "SERVER_ACTION" ? `server action ${name}()` : `${r.method} ${r.urlPath}`}: no rate limit in the handler, its file or middleware\n${ci.snippet(a, { after: 0 })}`,
        impact: `\`${r.urlPath}\` checks credentials or sends reset/OTP messages with no throttle. Attackers can guess passwords or codes at full speed and flood users' inboxes${/send|email|sms|otp/i.test(body) ? " (and your email/SMS bill)" : ""}.`,
        agentRemediationPrompt: `In ${r.file}, at the top of \`${name}\` (line ${line}), add a per-IP and per-account limit, e.g. \`const { success } = await ratelimit.limit(\`auth:\${ip}:\${email}\`); if (!success) return new Response("Too many attempts", { status: 429 });\` with @upstash/ratelimit (\`Ratelimit.slidingWindow(5, "15 m")\`), or slowapi / express-rate-limit on this path.`,
      });
    }
  },
);
