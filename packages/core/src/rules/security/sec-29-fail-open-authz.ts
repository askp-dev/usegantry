import { defineRule } from "../helpers";

/** A security decision that defaults to ALLOW when something fails. When an authorization/verification check is
 * wrapped in a try and its catch returns "allowed" (true / next() / a 2xx response), a dependency hiccup — the DB,
 * Redis, or the IdP timing out — silently grants access. Fail closed: on error, deny. */
const AUTHZ_CTX =
  /\bauthor(?:ize|ise|ization)|\bcan[A-Z]\w*|\bis(?:Allowed|Authorized|Admin|Owner)|permission|\bentitle|\bhasAccess\b|\bcheckAccess\b|\bguard\b|\brbac\b|\bacl\b|verif(?:y|ies)\w*(?:token|session|jwt|sig|signature|permission)?|authenticat|requireRole|ensure(?:Role|Admin|Owner|Auth)/;
/** The catch body hands back an "allowed" outcome. */
const ALLOW_IN_CATCH =
  /\breturn\s+true\b|\breturn\s+(?:await\s+)?(?:NextResponse\.)?next\s*\(|\.next\s*\(\s*\)\s*;?\s*$|\breturn\s+new\s+Response\s*\([^)]*\b(?:200|204)\b|\bres\.status\s*\(\s*(?:200|204)\s*\)|\breturn\s+\{\s*(?:ok|allowed|authorized|success)\s*:\s*true/;
const PY_ALLOW = /\breturn\s+True\b/;
const SKIP_FILE = /(?:^|\/)(?:test|tests|__tests__|fixtures?)\/|\.test\.|\.spec\./;

export const sec29FailOpenAuthz = defineRule(
  { id: "SEC-29", pillar: "SECURITY", severity: "HIGH", title: "Authorization Fails Open (Default-Allow on Error)" },
  (ctx, emit) => {
    for (const file of ctx.files.all) {
      const isPy = file.endsWith(".py");
      if ((!/\.[mc]?[tj]sx?$/.test(file) && !isPy) || SKIP_FILE.test(file)) continue;
      const ci = ctx.getCode(file);
      const src = ci.noComments;
      if (!/\bcatch\b|\bexcept\b/.test(src) || !AUTHZ_CTX.test(src)) continue;
      const catchRe = isPy ? /\bexcept\b[^\n:]*:/g : /\bcatch\s*(?:\([^)]*\))?\s*\{/g;
      for (const m of ci.findAll(catchRe, "noComments")) {
        // The catch/except body: braces for JS, the indented block for Python (bounded window).
        const start = m.index + m[0].length;
        const body = isPy ? bodyPy(src, start) : bodyBraces(src, m.index + m[0].length - 1);
        if (!body) continue;
        const allows = isPy ? PY_ALLOW.test(body) : ALLOW_IN_CATCH.test(body);
        if (!allows) continue;
        // The enclosing function must actually be an authz/verify decision, not unrelated code that happens to return true.
        const fn = ci.enclosingFunction(m.index) ?? ci.outerFunction(m.index);
        const ctxText = fn ? ci.slice(fn.bodyStart, Math.min(fn.bodyEnd, m.index), "noComments") : ci.slice(Math.max(0, m.index - 400), m.index, "noComments");
        const head = fn ? ci.slice(Math.max(0, fn.bodyStart - 120), fn.bodyStart, "noComments") : "";
        if (!AUTHZ_CTX.test(ctxText) && !AUTHZ_CTX.test(head)) continue;
        const line = ci.lineOf(m.index);
        emit({
          file,
          line,
          evidence: `authorization check defaults to allow on error\n${ci.snippet(m.index, { after: 0 })}`,
          impact:
            "When the DB / Redis / identity provider errors or times out, this grants access instead of denying it. An attacker who can induce that failure (or a transient outage) bypasses the check entirely.",
          agentRemediationPrompt: `In ${file}:${line}, fail closed: the catch/except around an authorization decision must deny (JS \`return false\` / \`return new Response(null, { status: 403 })\`; Python \`return False\` / raise). Log the error, don't swallow it into an allow.`,
        });
        break; // one finding per file is enough to flag the pattern
      }
    }
  },
);

/** Text inside a `{...}` block, given the index of its opening brace. Bounded to avoid runaway scans. */
function bodyBraces(src: string, openBrace: number): string | undefined {
  let depth = 0;
  const end = Math.min(src.length, openBrace + 600);
  for (let i = openBrace; i < end; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) return src.slice(openBrace + 1, i);
    }
  }
  return src.slice(openBrace + 1, end);
}

/** A Python suite after `except ...:` — the run of lines more indented than the `except` line. */
function bodyPy(src: string, afterColon: number): string {
  const rest = src.slice(afterColon, afterColon + 400);
  const nl = rest.indexOf("\n");
  return nl < 0 ? rest : rest.slice(nl + 1);
}
