import { AUTH_ASSERTION_RE, DB_MUTATION_RE, PRIVILEGE_COLUMN_RE, ROLE_PREDICATE_RE } from "../../context/patterns";
import type { RepoContext, RouteNode } from "../../context/types";
import { defineRule, isWebhookRoute, routeBody } from "../helpers";
import { routeClasses } from "../route-class";

/** `data: { role: … }` / `.update({ is_admin: … })` – a write that sets a privilege column. */
export function privilegeWrite(ctx: RepoContext, r: RouteNode): { at: number; column: string } | undefined {
  const { ci, a, b } = routeBody(ctx, r);
  const body = ci.slice(a, b, "masked");
  if (!DB_MUTATION_RE.test(body)) return;
  for (const m of body.matchAll(/\b(\w+)\s*(?::|(?=[,}]))/g)) {
    if (!PRIVILEGE_COLUMN_RE.test(m[1])) continue;
    const at = a + m.index;
    // Only keys inside a write call's arguments (not a select or a where on role).
    const before = ci.slice(Math.max(a, at - 300), at, "masked");
    if (!/(?:data|set|values|update|insert|upsert|create)\s*[:(]\s*(?:\[\s*)?\{[^}]*$/.test(before)) continue;
    return { at, column: m[1] };
  }
}

/** The middleware enforces a role for admin paths. */
function middlewareRole(ctx: RepoContext): boolean {
  return ctx.files.all.some(
    (f) =>
      /(?:^|\/)(?:src\/)?middleware\.[tj]s$|(?:^|\/)hooks\.server\.[tj]s$/.test(f) &&
      ROLE_PREDICATE_RE.test(ctx.getCode(f).masked) &&
      /admin/i.test(ctx.getText(f)),
  );
}

export const sec17MissingRoleCheck = defineRule(
  { id: "SEC-17", pillar: "SECURITY", severity: "CRITICAL", title: "Privileged Route With No Role Check", scope: "repo" },
  (ctx, emit) => {
    const mw = middlewareRole(ctx);
    for (const r of ctx.routes) {
      if (r.language === "go" || r.language === "rust" || isWebhookRoute(ctx, r)) continue;
      const admin = routeClasses(ctx, r).has("admin");
      const priv = privilegeWrite(ctx, r);
      if (!admin && !priv) continue;
      const { ci, a, b, fn } = routeBody(ctx, r);
      const body = ci.slice(a, b, "masked");
      const wrapper = `${fn?.wrapper ?? ""} ${fn?.decorators?.join(" ") ?? ""} ${fn ? ci.slice(fn.paramsStart, fn.paramsEnd + 1, "masked") : ""}`;
      if (ROLE_PREDICATE_RE.test(body) || ROLE_PREDICATE_RE.test(wrapper)) continue;
      if (admin && mw) continue;
      const authed = r.hasAuthGuard || AUTH_ASSERTION_RE.test(body);
      const at = priv?.at ?? a;
      const line = ci.lineOf(at);
      const name = r.handlerName ?? r.method;
      const what = priv ? `writes the \`${priv.column}\` column` : `is an admin route (${r.urlPath})`;
      emit({
        file: r.file,
        line,
        nodeRef: `route:${r.method} ${r.urlPath}`,
        evidence: `${r.method === "SERVER_ACTION" ? `server action ${name}()` : `${r.method} ${r.urlPath}`} ${what}; ${authed ? "it checks the user is signed in but never their role" : "no auth or role check"}\n${ci.snippet(at, { after: 0 })}`,
        impact: `${authed ? "Any signed-in user" : "Anyone"} can call \`${r.urlPath}\` and ${priv ? `set \`${priv.column}\`, making themselves an admin or upgrading their own plan` : "use admin functions: list, change or delete other users' data"}.`,
        agentRemediationPrompt: `In ${r.file}, right after the session check in \`${name}\` (line ${ci.lineOf(a)}), require the role: \`if (session.user.role !== "admin") return new Response("Forbidden", { status: 403 });\` (Clerk: \`await auth.protect({ role: "org:admin" })\`; Django: \`@user_passes_test(lambda u: u.is_staff)\`). Load the role from the database or a signed claim, never from the request body.`,
      });
    }
  },
);
