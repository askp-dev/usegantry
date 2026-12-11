import type { CodeIndex } from "../../context/code-index";
import type { RepoContext, TableSchema } from "../../context/types";
import { defineRule, snake } from "../helpers";

/** A collection read (`findMany`) on a Prisma-style client. Single-record reads (`findUnique`/`findFirst`) are
 * excluded: they are usually self-scoped (`where: { id: session.user.id }`) and returning your own full record is
 * fine. Over-fetch bites hardest on list endpoints, where one call dumps every row's hidden columns. */
const ORM_FINDMANY = /\b(?:prisma|db|tx|ctx\.(?:db|prisma))\.(\w+)\.findMany(?!\w)/;

/** Columns that must never leave the server embedded in a raw record. `isPII` (from the schema adapter) is the
 * broad net; the name list adds authz- and credential-sensitive fields the PII pass may not flag. */
const SENSITIVE_COL =
  /pass(?:word|wd|phrase)|secret|\bsalt\b|\bmfa|\btotp|private[_-]?key|api[_-]?key|access[_-]?token|refresh[_-]?token|session[_-]?token|\bssn\b|social[_-]?security|tax[_-]?id|card[_-]?number|\bcvv\b|\brouting\b|\biban\b|\broles?\b|is[_-]?admin|is[_-]?superuser|\bscopes?\b|\bpermissions?\b/i;

const sensitiveCols = (t: TableSchema | undefined): string[] =>
  (t?.columns ?? []).filter((c) => c.isPII || SENSITIVE_COL.test(snake(c.name))).map((c) => c.name);

/** Resolve a Prisma model (`prisma.user.…`) to its table, honouring `@@map` plurals the schema adapter stored. */
function resolveTable(ctx: RepoContext, model: string): TableSchema | undefined {
  const l = model.toLowerCase();
  for (const c of [l, `${l}s`, l.replace(/s$/, ""), l.replace(/y$/, "ies")]) {
    const t = ctx.dbTables.get(c);
    if (t) return t;
  }
  return undefined;
}

/** The identifier the read's result was assigned to, if any (`const users = await prisma.user.findMany(…)`). */
function resultVar(ci: CodeIndex, start: number): string | undefined {
  const pre = ci.slice(Math.max(0, start - 100), start, "masked");
  return /(?:const|let|var)\s+([\w$]+)\s*=\s*(?:await\s+)?[\w$.]*$/.exec(pre)?.[1];
}

export const sec23BoplaOverfetch = defineRule(
  { id: "SEC-23", pillar: "SECURITY", severity: "HIGH", title: "Broken Object Property-Level Authorization (Over-Fetch / Mass Disclosure)" },
  (ctx, emit) => {
    for (const file of ctx.files.serverRoutesAndActions) {
      const ci = ctx.getCode(file);
      if (ci.lang !== "js") continue;
      if (!ci.masked.includes("findMany")) continue; // cheap pre-check
      for (const call of ci.calls(ORM_FINDMANY)) {
        const model = ORM_FINDMANY.exec(call.callee)?.[1];
        if (!model) continue;
        const table = resolveTable(ctx, model);
        const leaked = sensitiveCols(table);
        if (!table || !leaked.length) continue;

        // An explicit `select`/`omit` is a field allowlist the developer chose: not over-fetch.
        const arg = ci.args(call)[0];
        if (arg && ci.masked[arg[0]] === "{") {
          const keys = ci.objectEntries(arg[0]).map((e) => e.key);
          if (keys.includes("select") || keys.includes("omit")) continue;
        }

        // The raw collection must be serialized straight to the client. If it's mapped to a DTO or destructured
        // first, the fields were chosen — not over-fetch — so stay silent.
        const fn = ci.enclosingFunction(call.start);
        const body = ci.slice(fn?.bodyStart ?? 0, fn?.bodyEnd ?? ci.text.length, "masked");
        const v = resultVar(ci, call.start);
        const served = v
          ? new RegExp(`(?:\\.json|\\.send)\\s*\\(\\s*(?:\\{\\s*(?:\\.\\.\\.\\s*)?)?${v}\\b|return\\s+(?:\\{\\s*(?:\\.\\.\\.\\s*)?)?${v}\\s*[);\\n}]`).test(
              body,
            )
          : /(?:\.json|\.send)\s*\(\s*await\b[^)]*\.findMany/.test(body);
        const transformed = v
          ? new RegExp(`\\b${v}\\s*\\.\\s*(?:map|flatMap|filter|reduce|forEach|pick|slice)\\b|(?:const|let|var)\\s*\\{[^}]*\\}\\s*=\\s*${v}\\b`).test(body)
          : false;
        if (!served || transformed) continue;

        const line = ci.lineOf(call.start);
        const cols = leaked.slice(0, 4).join(", ");
        emit({
          file,
          line,
          evidence: ci.snippet(call.start, { after: 0 }),
          impact: `This \`findMany\` on \`${table.name}\` is returned to the client with no field allowlist, so every row's sensitive columns (${cols}${leaked.length > 4 ? ", …" : ""}) go over the wire. A caller who passes the object-level/auth check still reads fields they should never see — OWASP API3:2023 (BOPLA).`,
          agentRemediationPrompt: `In ${file}:${line}, add an explicit \`select\` to the \`${model}.findMany\` call listing only the fields the client needs (e.g. \`select: { id: true, name: true }\`), or map the rows to a DTO before serializing. Never return ${cols} to the client.`,
        });
      }
    }
  },
);
