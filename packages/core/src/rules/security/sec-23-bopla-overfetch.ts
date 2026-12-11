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
function resolveModel(ctx: RepoContext, model: string): TableSchema | undefined {
  const l = model.toLowerCase();
  for (const c of [l, `${l}s`, l.replace(/s$/, ""), l.replace(/y$/, "ies")]) {
    const t = ctx.dbTables.get(c);
    if (t) return t;
  }
  return undefined;
}

/** True when the read result `v` is serialized straight to the client and not first mapped to a DTO. With no
 * result var (`Response.json(await …)`), fall back to matching an inline collection read in a response call. */
function serialisedRaw(body: string, v: string | undefined): boolean {
  if (!v) return /(?:\.json|\.send)\s*\(\s*await\b[^)]*\.(?:findMany|select)\b/.test(body);
  const served = new RegExp(
    `(?:\\.json|\\.send)\\s*\\(\\s*(?:\\{\\s*(?:\\.\\.\\.\\s*)?)?${v}\\b|return\\s+(?:\\{\\s*(?:\\.\\.\\.\\s*)?)?${v}\\s*[);\\n}]`,
  ).test(body);
  const transformed = new RegExp(`\\b${v}\\s*\\.\\s*(?:map|flatMap|filter|reduce|forEach|pick|slice)\\b`).test(body);
  return served && !transformed;
}

export const sec23BoplaOverfetch = defineRule(
  { id: "SEC-23", pillar: "SECURITY", severity: "HIGH", title: "Broken Object Property-Level Authorization (Over-Fetch / Mass Disclosure)" },
  (ctx, emit) => {
    for (const file of ctx.files.serverRoutesAndActions) {
      const ci = ctx.getCode(file);
      if (ci.lang !== "js") continue;

      const report = (table: TableSchema, leaked: string[], callStart: number, fix: string) => {
        const line = ci.lineOf(callStart);
        const cols = leaked.slice(0, 4).join(", ") + (leaked.length > 4 ? ", …" : "");
        emit({
          file,
          line,
          evidence: ci.snippet(callStart, { after: 0 }),
          impact: `This collection read on \`${table.name}\` is returned to the client with no field allowlist, so every row's sensitive columns (${cols}) go over the wire. A caller who passes the object-level/auth check still reads fields they should never see — OWASP API3:2023 (BOPLA).`,
          agentRemediationPrompt: `In ${file}:${line}, ${fix} Never return ${cols} to the client.`,
        });
      };

      // --- Prisma: prisma.<model>.findMany(...) with no select/omit, returned raw ---
      if (ci.masked.includes("findMany"))
        for (const call of ci.calls(ORM_FINDMANY)) {
          const model = ORM_FINDMANY.exec(call.callee)?.[1];
          if (!model) continue;
          const table = resolveModel(ctx, model);
          const leaked = sensitiveCols(table);
          if (!table || !leaked.length) continue;
          const arg = ci.args(call)[0];
          if (arg && ci.masked[arg[0]] === "{") {
            const keys = ci.objectEntries(arg[0]).map((e) => e.key);
            if (keys.includes("select") || keys.includes("omit")) continue; // developer chose fields
          }
          const fn = ci.enclosingFunction(call.start);
          const body = ci.slice(fn?.bodyStart ?? 0, fn?.bodyEnd ?? ci.text.length, "masked");
          if (!serialisedRaw(body, resultVar(ci, call.start))) continue;
          report(
            table,
            leaked,
            call.start,
            `add an explicit \`select\` to the \`${model}.findMany\` call (e.g. \`select: { id: true, name: true }\`), or map the rows to a DTO before serializing.`,
          );
        }

      // --- Supabase: supabase.from("t").select() / .select("*") (no explicit columns), returned raw ---
      if (ci.masked.includes(".from(") && ci.masked.includes(".select("))
        for (const call of ci.calls(/\.select(?!\w)/)) {
          const pre = ci.slice(Math.max(0, call.start - 200), call.start, "noComments"); // keep string literals
          const fromM = /\.from\(\s*["'`](\w+)["'`]\s*\)\s*$/.exec(pre); // supabase `.from("t").select(…)`
          if (!fromM) continue;
          const table = ctx.dbTables.get(fromM[1].toLowerCase());
          const leaked = sensitiveCols(table);
          if (!table || !leaked.length) continue;
          const arg = ci.args(call)[0];
          if (arg) {
            const txt = ci.slice(arg[0], arg[1], "noComments").trim();
            const star = txt === "" || /^["'`]\s*\*\s*["'`]$/.test(txt);
            if (!star && /["'`][^"'`]*[a-z_]/i.test(txt)) continue; // explicit column list → safe
          }
          const vm = /\{\s*data(?:\s*:\s*([\w$]+))?\s*[,}]/.exec(pre); // supabase returns { data, error }
          const v = vm ? (vm[1] ?? "data") : undefined;
          const fn = ci.enclosingFunction(call.start);
          const body = ci.slice(fn?.bodyStart ?? 0, fn?.bodyEnd ?? ci.text.length, "masked");
          if (!serialisedRaw(body, v)) continue;
          report(
            table,
            leaked,
            call.start,
            `pass an explicit column list to \`.select("id, name")\` instead of \`select("*")\`, or map the rows to a DTO before serializing.`,
          );
        }
    }

    // Drizzle (`db.select().from(table)` with an empty projection) and Mongoose (`Model.find()`) collection reads
    // are a documented follow-up: their table reference is a JS binding, not a string, so resolving the schema
    // reliably needs more than a name lookup.
  },
);

/** The identifier a Prisma read's result was assigned to, if any (`const users = await prisma.user.findMany(…)`). */
function resultVar(ci: CodeIndex, start: number): string | undefined {
  const pre = ci.slice(Math.max(0, start - 100), start, "masked");
  return /(?:const|let|var)\s+([\w$]+)\s*=\s*(?:await\s+)?[\w$.]*$/.exec(pre)?.[1];
}
