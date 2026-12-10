import { defineRule, routeBody } from "../helpers";
import { routeClasses } from "../route-class";

/** Guessable token sources. */
const WEAK_TOKEN_RE =
  /\bMath\.random\s*\(|\bDate\.now\s*\(\s*\)\s*\.toString|\buuid(?:v1|\.v1)\s*\(|(?<![\w.])v1\s*\(|\buuid\.uuid1\s*\(|\brandom\.(?:random|randint|choice)\s*\(/;
/** A token key in a write. */
const TOKEN_KEY_RE =
  /\b(?:reset_?[Tt]oken|resetPasswordToken|password_?[Rr]eset_?[Tt]oken|verif\w*_?[Tt]oken|magic_?[Tt]oken|token|tokenHash|token_hash|code|otp)\s*[:=]/;
const EXPIRY_RE = /\bexpir\w*|\bttl\b|\bvalid_?until\b|\bvalidUntil\b|\bmaxAge\b/i;
/** The not-found branch answers differently from the found one. */
const ENUM_RE =
  /\bif\s*\(\s*!\s*\w+\s*\)\s*(?:\{\s*)?return\b[^;\n]*(?:status\s*:\s*40[04]|not\s*found|no\s+(?:account|user)|does\s*n[o']t\s+exist|unknown\s+email|404)|\bif\s+not\s+\w+\s*:\s*\n?\s*raise\s+HTTPException\s*\(\s*(?:status_code\s*=\s*)?404/i;

export const sec20ResetTokens = defineRule({ id: "SEC-20", pillar: "SECURITY", severity: "HIGH", title: "Weak Password-Reset Tokens or Flow" }, (ctx, emit) => {
  for (const r of ctx.routes) {
    if (r.language === "go" || r.language === "rust") continue;
    const cls = routeClasses(ctx, r);
    if (!cls.has("reset") && !(cls.has("auth-flow") && /verify|magic|otp/i.test(`${r.urlPath} ${r.handlerName ?? ""}`))) continue;
    const { ci, a, b } = routeBody(ctx, r);
    const text = ci.slice(a, b, "noComments");
    const where = `${r.method === "SERVER_ACTION" ? `server action ${r.handlerName}()` : `${r.method} ${r.urlPath}`}`;
    const report = (off: number, problem: string, impact: string, fix: string) => {
      const line = ci.lineOf(a + off);
      emit({
        file: r.file,
        line,
        nodeRef: `route:${r.method} ${r.urlPath}`,
        evidence: `${where}: ${problem}\n${ci.snippet(a + off, { after: 0 })}`,
        impact,
        agentRemediationPrompt: `In ${r.file}:${line}, ${fix}`,
      });
    };
    const weak = text.search(WEAK_TOKEN_RE);
    if (weak >= 0)
      report(
        weak,
        "reset token from a non-cryptographic source",
        "`Math.random`, timestamps and uuid v1 are predictable. An attacker who requests a reset for a victim can guess the token and take over the account.",
        'generate the token with `crypto.randomBytes(32).toString("base64url")` (Python: `secrets.token_urlsafe(32)`), store only its SHA-256 hash, and email the raw value.',
      );
    // Stored with no expiry.
    const store = /\.(?:create|update|upsert|insert|set)\s*\(/g;
    for (let m = store.exec(text); m; m = store.exec(text)) {
      const close = ci.matchClose(a + m.index + m[0].length - 1);
      const args = close > 0 ? ci.slice(a + m.index, close, "noComments") : "";
      if (!TOKEN_KEY_RE.test(args) || EXPIRY_RE.test(args) || /token\s*:\s*null|token\s*=\s*None/i.test(args)) continue;
      report(
        m.index,
        "token stored with no expiry",
        "A reset token with no expiry stays valid forever. One leaked email or log line lets an attacker reset the password months later.",
        "store an expiry with the token (`expiresAt: new Date(Date.now() + 30 * 60_000)`), reject expired tokens when they are used, and clear the token (`resetToken: null`) after a successful reset.",
      );
      break;
    }
    const en = text.search(ENUM_RE);
    if (en >= 0)
      report(
        en,
        "different response for an unknown email",
        "The reset endpoint says whether an email has an account, so attackers can check which emails are registered and target those users.",
        'return the same 200 response (e.g. `{ ok: true, message: "If that email exists, we sent a link" }`) whether or not the user exists, and do the lookup + email in the background.',
      );
  }
});
