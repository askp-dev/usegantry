import type { TableSchema } from "../../context/types";
import { defineRule, routeBody, snake } from "../helpers";
import { routeClasses } from "../route-class";

const OWNER_FK = /^(?:user|owner|org|organization|tenant|author|account|team|workspace|member|customer|created_by)_?id$/i;
/** The query is limited to rows meant to be public. */
const PUBLIC_FILTER_RE = /\b(?:is_?public|isPublic|published|is_published|isPublished|visibility|visible|listed)\b\s*["'`]?\s*[:,=]/i;

const ownerColumn = (t: TableSchema | undefined) =>
  t?.columns.find((c) => OWNER_FK.test(snake(c.name)) && (c.foreignKeyTable || /^(?:user|owner|org|tenant)_id$/i.test(snake(c.name))));

export const sec18UnauthRead = defineRule(
  { id: "SEC-18", pillar: "SECURITY", severity: "HIGH", title: "Unauthenticated Read of User-Scoped Data" },
  (ctx, emit) => {
    for (const r of ctx.routes) {
      if (r.method !== "GET" || r.language === "go" || r.language === "rust") continue;
      if (!routeClasses(ctx, r).has("public-read")) continue;
      const owned = r.dbTablesAccessed
        .map((n) => [n, ctx.dbTables.get(n.toLowerCase())] as const)
        .map(([n, t]) => [n, ownerColumn(t)?.name] as const)
        .filter(([, c]) => !!c);
      if (!owned.length) continue;
      const { ci, a, b } = routeBody(ctx, r);
      if (PUBLIC_FILTER_RE.test(ci.slice(a, b, "noComments"))) continue;
      const q = ci.slice(a, b, "masked").search(new RegExp(`\\b(?:${owned.map(([n]) => n).join("|")})\\b|from\\s*\\(`, "i"));
      const at = q >= 0 ? a + q : a;
      const line = ci.lineOf(at);
      const list = owned.map(([n, c]) => `\`${n}\` (owned via ${c})`).join(", ");
      emit({
        file: r.file,
        line,
        nodeRef: `route:${r.method} ${r.urlPath}`,
        evidence: `GET ${r.urlPath}: no auth check, reads ${list} with no public/published filter\n${ci.snippet(at, { after: 0 })}`,
        impact: `Anyone on the internet can call \`GET ${r.urlPath}\` and read rows that belong to individual users (${owned.map(([n]) => n).join(", ")}). Scrapers find these endpoints from your client bundle.`,
        agentRemediationPrompt: `In ${r.file}, at the top of the GET handler (line ${ci.lineOf(a)}), require a session (\`const session = await auth(); if (!session?.user) return new Response("Unauthorized", { status: 401 });\`) and filter the query by \`${owned[0][1]}: session.user.id\`. If this data is meant to be public, add an explicit \`published: true\` (or \`is_public\`) filter and select only public columns.`,
      });
    }
  },
);
