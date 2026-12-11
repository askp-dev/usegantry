import { defineRule } from "../helpers";

/** Comparing a secret, token, signature or API key with `===`/`!==` leaks, through response timing, how many
 * leading bytes matched — enough to forge a valid value byte by byte. Secrets must be compared in constant time
 * (`crypto.timingSafeEqual`, `crypto.subtle`, or Python `hmac.compare_digest`). */
const SECRET_CMP = /\b(\w*(?:token|secret|signature|sig|hmac|api[_-]?key|digest|passwordhash|password_hash)\w*)\s*(===?|!==?)\s*([^;\n){}&|?]+)/gi;
/** Right-hand sides that aren't a secret value (presence/length/type checks, not a comparison of two secrets). */
const NOT_SECRET_RHS = /^(?:null|undefined|void 0|true|false|''|""|``|0|-1|NaN|\d+|\.length\b|[\w.]*\.length\b)/;
const SKIP_FILE = /(?:^|\/)(?:test|tests|__tests__|fixtures?)\/|\.test\.|\.spec\./;

export const sec26TimingCompare = defineRule(
  { id: "SEC-26", pillar: "SECURITY", severity: "HIGH", title: "Secret Compared in Non-Constant Time" },
  (ctx, emit) => {
    for (const file of ctx.files.all) {
      if (!/\.[mc]?[tj]sx?$/.test(file) || SKIP_FILE.test(file)) continue;
      const ci = ctx.getCode(file);
      if (!/token|secret|signature|\bsig\b|hmac|api[_-]?key|digest/i.test(ci.noComments)) continue;
      for (const m of ci.findAll(SECRET_CMP, "noComments")) {
        const rhs = (m[3] ?? "").trim();
        if (!rhs || NOT_SECRET_RHS.test(rhs)) continue; // presence/length check, not a secret-vs-secret compare
        // A constant-time primitive on the same line means the `===` is a length guard, not the secret compare.
        const lineText = ci.slice(m.index, Math.min(ci.text.length, m.index + 120), "noComments");
        if (/timingSafeEqual|compare_digest|subtle/.test(lineText)) continue;
        const line = ci.lineOf(m.index);
        emit({
          file,
          line,
          evidence: `secret compared with ${m[2]}\n${ci.snippet(m.index, { after: 0 })}`,
          impact:
            "String equality short-circuits on the first differing byte, so response time reveals the matching prefix. An attacker can recover a valid token, HMAC or API key one byte at a time.",
          agentRemediationPrompt: `In ${file}:${line}, compare the secret in constant time: Node \`crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b))\` (guard equal lengths first), or Python \`hmac.compare_digest(a, b)\`. Never use \`===\`/\`!==\` on \`${m[1]}\`.`,
        });
      }
    }
  },
);
