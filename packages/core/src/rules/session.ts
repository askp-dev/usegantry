/**
 * Cookie-session detector (Sprint 20, SEC-13 / SEC-19): which cookie-session stack the app uses, the
 * auth cookies it sets by hand, and whether cross-site requests are already refused (SameSite / CSRF token).
 */
import type { RepoContext } from "../context/types";

export interface CookieSetter {
  file: string;
  line: number;
  start: number;
  /** Cookie name literal ("" when not a literal). */
  name: string;
  /** Options object text ("" when none passed). */
  options: string;
  evidence: string;
}

export interface SessionFacts {
  /** Session libraries in use (next-auth, iron-session, express-session, lucia, flask-login, django) or "hand-rolled". */
  libs: string[];
  /** Hand-set auth cookies. */
  setters: CookieSetter[];
  /** Why cross-site POSTs are already refused, when they are. */
  defense?: string;
}

/** Cookie names that carry a login. */
const AUTH_COOKIE_RE = /session|sess\b|sid\b|token|auth|jwt|refresh|access|login|remember/i;
const SETTER_RE =
  /\bcookies\s*\(\s*\)\s*\.set|\(\s*await\s+cookies\s*\(\s*\)\s*\)\s*\.set|\bcookieStore\.set|\.cookies\.set|\b(?:res|response|reply)\.(?:cookie|setCookie)|\b(?:response|resp|res)\.set_cookie|\bsetCookie|\bserializeCookie|\bcookie\.serialize/;
const CSRF_TOKEN_RE =
  /\bcsurf\b|\bcsrf-csrf\b|@edge-csrf\/|\btiny-csrf\b|\blusca\b|\bdoubleCsrf\b|\bcsrfProtect\b|\bCSRFProtect\b|\bcsrf_token\b|\bcsrfToken\b|x-csrf-token|x-xsrf-token|\bverifyCsrf\w*|\bvalidateCsrf\w*|\bCsrfViewMiddleware\b/;
/** Origin / Referer compared against the app's own host. */
export const ORIGIN_CHECK_RE =
  /headers\.get\(\s*["'](?:origin|referer)["']\s*\)[^\n;]*(?:!==|===|!=|==|startsWith|includes|new URL)|\b(?:origin|referer)\s*(?:!==|===|!=|==)\s*[\w.]+|\bverifyOrigin\w*\s*\(|\bcheckOrigin\w*\s*\(|\bisSameOrigin\w*\s*\(|\bsameOrigin\s*\(/;
const SAMESITE_OK_RE =
  /sameSite\s*:\s*["'`]?(?:strict|lax)\b|sameSite\s*:\s*true\b|samesite\s*=\s*["']?(?:strict|lax)\b|SESSION_COOKIE_SAMESITE\s*=\s*["'](?:Strict|Lax)["']/i;
const SAMESITE_NONE_RE = /sameSite\s*:\s*(?:["'`]none["'`]|false)|SESSION_COOKIE_SAMESITE\s*=\s*None/i;

const cache = new WeakMap<RepoContext, SessionFacts>();

export function sessionFacts(ctx: RepoContext): SessionFacts {
  const hit = cache.get(ctx);
  if (hit) return hit;
  const dep = (n: string) => ctx.dependencies.has(n);
  const libs: string[] = [];
  if (dep("next-auth") || dep("@auth/core") || dep("@auth/nextjs") || dep("@auth/sveltekit")) libs.push("next-auth");
  if (dep("iron-session")) libs.push("iron-session");
  if (dep("express-session") || dep("cookie-session")) libs.push("express-session");
  if (dep("lucia") || [...ctx.dependencies.keys()].some((k) => k.startsWith("@lucia-auth/"))) libs.push("lucia");
  if (dep("pypi:flask-login") || dep("pypi:flask")) libs.push("flask-login");
  if (dep("pypi:django")) libs.push("django");

  const setters: CookieSetter[] = [];
  let code = "";
  for (const file of ctx.files.all) {
    if (!/\.(?:[mc]?[tj]sx?|py)$/.test(file) || ctx.files.frontendComponents.includes(file) || /(?:^|\/)(?:test|tests|__tests__)\/|\.test\./.test(file))
      continue;
    const ci = ctx.getCode(file);
    if (!/cookie|session|csrf|origin|SAMESITE|MIDDLEWARE/i.test(ci.masked)) continue;
    code += `${ci.noComments}\n`;
    if (!/cookie/i.test(ci.masked)) continue;
    for (const call of ci.calls(SETTER_RE)) {
      const args = ci.args(call);
      if (!args.length) continue;
      let name = ci.stringAt(args[0][0]) ?? "";
      let options = "";
      const firstText = ci.slice(args[0][0], args[0][1], "noComments");
      if (ci.masked[args[0][0]] === "{") {
        // `cookies().set({ name: "session", value, httpOnly… })`
        options = firstText;
        name = /\bname\s*:\s*["'`]([^"'`]+)/.exec(firstText)?.[1] ?? "";
      } else if (args[2]) options = ci.slice(args[2][0], args[2][1], "noComments");
      else if (/set_cookie/.test(call.callee)) options = ci.slice(args[0][0], args[args.length - 1][1], "noComments");
      if (!name || !AUTH_COOKIE_RE.test(name)) continue;
      setters.push({ file, line: call.line, start: call.start, name, options, evidence: ci.snippet(call.start, { after: 0 }) });
    }
  }
  if (setters.length) libs.push("hand-rolled");

  let defense: string | undefined;
  if (CSRF_TOKEN_RE.test(code) || dep("csurf") || dep("csrf-csrf") || dep("@edge-csrf/nextjs") || dep("pypi:flask-wtf")) defense = "a CSRF token check";
  else if (ORIGIN_CHECK_RE.test(code)) defense = "an Origin/Referer check";
  else if (SAMESITE_NONE_RE.test(code)) defense = undefined;
  else if (setters.length) {
    if (setters.every((s) => SAMESITE_OK_RE.test(s.options))) defense = "SameSite=Lax/Strict on the session cookie";
  } else if (libs.includes("express-session") || libs.includes("flask-login")) {
    if (SAMESITE_OK_RE.test(code)) defense = "SameSite=Lax/Strict on the session cookie";
  } else if (libs.includes("django")) {
    // Django ships CsrfViewMiddleware; it is only off when MIDDLEWARE is written out without it.
    if (!/\bMIDDLEWARE\s*=/.test(code)) defense = "Django's CSRF middleware";
  } else if (libs.length) defense = "the library's SameSite=Lax session cookie";
  const facts: SessionFacts = { libs, setters, defense };
  cache.set(ctx, facts);
  return facts;
}
