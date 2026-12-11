import { defineRule } from "../helpers";

/** `Math.random()` (and Python's `random` module) is a non-cryptographic PRNG: its output is predictable, so a
 * token, OTP, password, session id or reset code built from it can be guessed or reproduced. This fires only when
 * the weak RNG is used in a security-sensitive context, so jitter/sampling/animation uses stay silent. */
const WEAK_RNG = /\bMath\.random\s*\(\)|\brandom\.(?:random|randint|randrange|choice|getrandbits|sample|uniform)\s*\(/g;
const SECRET_CTX =
  /token|otp\b|one[_-]?time|secret|passw(?:or)?d|\bpwd\b|api[_-]?key|session[_-]?id|\bnonce\b|\bsalt\b|verif\w*|\breset\b|magic[_-]?link|\bcsrf\b|\buuid\b|\bguid\b|recovery|\bcode\b|credential/i;
const SKIP_FILE = /(?:^|\/)(?:test|tests|__tests__|fixtures?)\/|\.test\.|\.spec\./;

export const sec27WeakRandom = defineRule(
  { id: "SEC-27", pillar: "SECURITY", severity: "HIGH", title: "Insecure Randomness for a Token / Secret" },
  (ctx, emit) => {
    for (const file of ctx.files.all) {
      if (!/\.[mc]?[tj]sx?$|\.py$/.test(file) || SKIP_FILE.test(file)) continue;
      const ci = ctx.getCode(file);
      if (!/Math\.random|random\./.test(ci.noComments) || !SECRET_CTX.test(ci.noComments)) continue;
      for (const m of ci.findAll(WEAK_RNG, "noComments")) {
        // Security context must be close by: the enclosing assignment/function, not just somewhere in the file.
        const around = ci.slice(Math.max(0, m.index - 160), Math.min(ci.text.length, m.index + 80), "noComments");
        if (!SECRET_CTX.test(around)) continue;
        const line = ci.lineOf(m.index);
        emit({
          file,
          line,
          evidence: `weak PRNG used for a secret\n${ci.snippet(m.index, { after: 0 })}`,
          impact:
            "A non-cryptographic PRNG is predictable from a few outputs (and reseeds across workers), so an attacker can guess or reproduce the token/OTP/reset code and take over accounts or sessions.",
          agentRemediationPrompt: `In ${file}:${line}, generate the value with a CSPRNG: Node \`crypto.randomBytes(32).toString("base64url")\` / \`crypto.randomInt(min, max)\`, Web \`crypto.getRandomValues\`, or Python \`secrets.token_urlsafe(32)\` / \`secrets.randbelow(n)\`.`,
        });
      }
    }
  },
);
