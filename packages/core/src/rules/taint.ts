/**
 * Lightweight intra-function taint (Sprint 20): request input → named sinks inside one function body.
 * Sources are a parameter so AI-01 (Sprint 21) can pass model output instead of request input.
 * Propagation is plain `const x = <expr using a tainted name>` (three passes); a sanitizer on the RHS stops it.
 */
import type { CodeIndex } from "../context/code-index";
import { DB_MUTATION_RE } from "../context/patterns";
import { VALIDATION_RE } from "./helpers";

export type SinkClass = "db" | "fs" | "shell" | "fetch" | "html" | "redirect";

/** Request bodies and query strings: `req.json()`, `formData()`, `request.body`, `searchParams.get` (route params are typed path segments, not bodies). */
export const REQUEST_SOURCE_RE =
  /\breq\.(?:body|query|json|formData|text)\b|\brequest\.(?:body|json|form|formData|query_params|args|get_json|values)\b|\bsearchParams\b|\.formData\s*\(|\bevent\.request\.(?:json|formData)\b|\bctx\.request\.body\b|\bObject\.fromEntries\s*\(/;
/** A database read: its result is a stored row, not request input. */
const DB_READ_RE = /\b(?:prisma|db|tx|supabase\w*|knex|drizzle|session)\b[\w.$]*\.(?:find\w*|select\w*|get\w*|query\w*|first\w*)\s*\(/;

export const SINKS: Record<SinkClass, RegExp> = {
  db: new RegExp(`(?:${DB_MUTATION_RE.source})`, "i"),
  fs: /\b(?:fs|fsp|promises)\.(?:writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|rename|renameSync|unlink|unlinkSync|rm|rmSync|readFile|readFileSync|createReadStream|mkdir)\s*\(|\b(?:writeFile|appendFile|createWriteStream|readFile|unlink)\s*\(|\bBun\.write\s*\(|\bshutil\.\w+\s*\(|\bos\.(?:remove|unlink|rename)\s*\(/,
  shell:
    /\b(?:exec|execSync|execFile|execFileSync|spawn|spawnSync|execa|execaCommand)\s*\(|\bchild_process\.\w+\s*\(|\bBun\.spawn(?:Sync)?\s*\(|\bsubprocess\.(?:run|call|check_output|Popen)\s*\(|\bos\.(?:system|popen)\s*\(/,
  fetch:
    /(?:^|[^\w.$])fetch\s*\(|\baxios(?:\.\w+)?\s*\(|\b(?:got|ky|ofetch|\$fetch|undici\.request)\s*\(|\b(?:requests|httpx)\.(?:get|post|put|patch|delete|request)\s*\(/,
  html: /\binnerHTML\s*=|\bdangerouslySetInnerHTML\b|\bres\.send\s*\(|\bdocument\.write\s*\(|\bHTMLResponse\s*\(/,
  redirect: /\b(?:redirect|permanentRedirect)\s*\(|\b(?:res|reply|NextResponse|Response)\.redirect\s*\(|\bRedirectResponse\s*\(/,
};

const SINK_CLASSES = Object.keys(SINKS) as SinkClass[];
const SINKS_G = Object.fromEntries(SINK_CLASSES.map((k) => [k, new RegExp(SINKS[k].source, `g${SINKS[k].flags}`)])) as Record<SinkClass, RegExp>;

export interface TaintFlow {
  sink: SinkClass;
  /** Offset of the sink in the CodeIndex. */
  at: number;
  /** The tainted argument text (or the matched source). */
  expr: string;
}

export interface TaintOptions {
  sources?: RegExp;
  sinks?: SinkClass[];
  /** RHS patterns that clean a value (schema parse by default). */
  sanitizers?: RegExp;
  /** Names already tainted on entry (e.g. a server action's FormData parameter). */
  seed?: string[];
}

/** Names in [a,b) that hold source-derived values. */
export function taintedNames(ci: CodeIndex, a: number, b: number, o: TaintOptions = {}): Set<string> {
  const sources = o.sources ?? REQUEST_SOURCE_RE;
  const sanitizers = o.sanitizers ?? VALIDATION_RE;
  const tainted = new Set(o.seed ?? []);
  const seg = ci.slice(a, b, "noComments");
  const decls = [
    ...seg.matchAll(/\b(?:const|let|var)\s+(\{[^}]*\}|\[[^\]]*\]|[\w$]+)\s*(?::[^=\n]+)?=\s*([^;\n]+)/g),
    ...seg.matchAll(/^\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*(?::\s*[\w[\], |]+)?=(?!=)\s*([^\n]+)/gm),
  ];
  for (let pass = 0; pass < 3; pass++) {
    const names = namesRe(tainted);
    for (const [, lhs, rhs] of decls) {
      if (sanitizers.test(rhs)) continue;
      if (!sources.test(rhs) && (!names?.test(rhs) || DB_READ_RE.test(rhs))) continue;
      // `{ a: b }` destructuring binds b; plain names bind themselves.
      for (const name of lhs.replace(/[\w$]+\s*:/g, "").match(/[A-Za-z_$][\w$]*/g) ?? []) tainted.add(name);
    }
  }
  return tainted;
}

/** Sink calls in [a,b) whose arguments carry a source value (directly or through a tainted name). */
export function taintFlows(ci: CodeIndex, a: number, b: number, o: TaintOptions = {}): TaintFlow[] {
  const sources = o.sources ?? REQUEST_SOURCE_RE;
  const sanitizers = o.sanitizers ?? VALIDATION_RE;
  // No source in the body and nothing seeded: nothing can flow.
  if (!o.seed?.length && !sources.test(ci.slice(a, b, "noComments"))) return [];
  const tainted = taintedNames(ci, a, b, o);
  const out: TaintFlow[] = [];
  const seen = new Set<number>();
  const names = namesRe(tainted);
  const body = ci.slice(a, b, "masked");
  for (const sink of o.sinks ?? SINK_CLASSES) {
    const re = SINKS_G[sink];
    re.lastIndex = 0;
    for (let m = re.exec(body); m; m = re.exec(body)) {
      const at = a + m.index;
      if (seen.has(at)) continue;
      const span = argSpan(ci, at, a + m.index + m[0].length, b);
      if (!span) continue;
      const args = ci.slice(span[0], span[1], "noComments");
      if (sanitizers.test(args)) continue;
      const hit = args.match(sources)?.[0] ?? (names ? names.exec(args)?.[1] : undefined);
      if (!hit) continue;
      seen.add(at);
      out.push({ sink, at, expr: hit });
    }
  }
  return out.sort((x, y) => x.at - y.at);
}

/** Argument text of the call (or the assigned RHS for `innerHTML =`) starting at the sink match. */
function argSpan(ci: CodeIndex, start: number, matchEnd: number, b: number): [number, number] | null {
  const open = ci.masked.lastIndexOf("(", matchEnd);
  if (open >= start && open < matchEnd + 1) {
    const close = ci.matchClose(open);
    if (close > open) {
      // Supabase / ORM chains: `from(x).insert(y)` → include the whole chain up to the last call.
      const callEnd = chainEnd(ci, close, b);
      return [open + 1, callEnd];
    }
  }
  const eol = ci.masked.indexOf("\n", matchEnd);
  return [matchEnd, Math.min(eol < 0 ? b : eol, b)];
}

function chainEnd(ci: CodeIndex, close: number, b: number): number {
  let end = close;
  for (;;) {
    const m = /^\s*\.\s*[\w$]+\s*\(/.exec(ci.masked.slice(end + 1, Math.min(b, end + 200)));
    if (!m) return end;
    const c = ci.matchClose(end + m[0].length);
    if (c < 0) return end;
    end = c;
  }
}

/** One regex for "refers to any of these names" (same boundaries as `refersTo`). */
function namesRe(names: Set<string>): RegExp | null {
  if (!names.size) return null;
  return new RegExp(`(?:^|[^\\w$.])(${[...names].map((n) => n.replace(/\$/g, "\\$")).join("|")})\\b`);
}
