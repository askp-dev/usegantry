import { DB_MUTATION_RE } from "../../context/patterns";
import { defineRule, isWebhookRoute, routeBody } from "../helpers";
import { routeClasses } from "../route-class";
import { privilegeWrite } from "../security/sec-17-missing-role-check";

/** Deleting a user / account, or a refund. */
const PRIVILEGED_OP_RE =
  /\b(?:prisma|db|tx)\.(?:user|users|account|accounts|profile|profiles|member|members)\.(?:delete|deleteMany)\s*\(|\bauth\.admin\.deleteUser\s*\(|\.from\s*\(\s*["'`](?:users|profiles|accounts|members)["'`]\s*\)\s*\.\s*delete\s*\(|\brefunds\.create\s*\(|\bdeleteUser\s*\(|\bUser\.objects\.[^\n]*\.delete\s*\(/;
/** A write to an audit / activity / events table, or an audit logger call. */
const AUDIT_WRITE_RE =
  /\b(?:prisma|db|tx)\.(?:audit\w*|activity\w*|event|events|adminAction\w*)\.(?:create|createMany|insert)\s*\(|\.from\s*\(\s*["'`](?:audit\w*|activity\w*|events|admin_actions?)["'`]\s*\)\s*\.\s*insert\s*\(|\b(?:audit|auditLog|logAudit|recordAudit|writeAudit|trackAdminAction|logActivity|recordEvent|audit_log)\w*\s*\(|\binsert\s*\(\s*(?:audit\w*|activity\w*)\b/i;
const AUDIT_TABLE_RE = /^(?:audit\w*|activity\w*|events?|admin_actions?|\w+_audit(?:_log)?s?)$/i;

export const ops05AuditTrail = defineRule(
  { id: "OPS-05", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "No Audit Trail for Privileged Actions" },
  (ctx, emit) => {
    const hasTable = [...ctx.dbTables.keys()].some((t) => AUDIT_TABLE_RE.test(t.replace(/^\w+\./, "")));
    for (const r of ctx.routes) {
      if (r.language === "go" || r.language === "rust" || isWebhookRoute(ctx, r)) continue;
      const { ci, a, b } = routeBody(ctx, r);
      const body = ci.slice(a, b, "masked");
      const text = ci.slice(a, b, "noComments");
      const priv = privilegeWrite(ctx, r);
      const op = text.search(PRIVILEGED_OP_RE);
      const adminMut = routeClasses(ctx, r).has("admin") ? body.search(DB_MUTATION_RE) : -1;
      const off = priv ? priv.at - a : op >= 0 ? op : adminMut;
      if (off < 0 || AUDIT_WRITE_RE.test(text)) continue;
      const what = priv ? `changes \`${priv.column}\`` : op >= 0 ? "deletes a user/account or issues a refund" : "is an admin mutation";
      const line = ci.lineOf(a + off);
      const name = r.handlerName ?? r.method;
      emit({
        file: r.file,
        line,
        nodeRef: `route:${r.method} ${r.urlPath}`,
        evidence: `${r.method === "SERVER_ACTION" ? `server action ${name}()` : `${r.method} ${r.urlPath}`} ${what} with no audit write${hasTable ? "" : " (the schema has no audit table)"}\n${ci.snippet(a + off, { after: 0 })}`,
        impact:
          "When an account is deleted, a role changes or a refund goes out, nothing records who did it and when. You can't investigate abuse or a compromised admin, or answer a customer or auditor.",
        agentRemediationPrompt: `In ${r.file}, in \`${name}\` next to line ${line}, write an audit row in the same transaction: \`await prisma.auditLog.create({ data: { actorId: session.user.id, action: "${priv ? `${priv.column}.change` : "user.delete"}", targetId, at: new Date() } })\`${hasTable ? "" : ` (add an append-only \`AuditLog\` model / \`audit_logs\` table with RLS first)`}.`,
      });
    }
  },
);
