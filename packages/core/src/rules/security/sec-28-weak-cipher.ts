import { defineRule } from "../helpers";

/** Symmetric encryption that leaks plaintext structure or is replayable: ECB mode (identical blocks encrypt
 * identically), or a hardcoded/static IV/nonce (defeats semantic security and, in CTR/GCM, is catastrophic —
 * reusing a nonce under one key breaks confidentiality and, for GCM, authentication). */
const ECB = /\bcreateCipheriv?\s*\(\s*["'`][\w-]*-ecb\b|\bAES\.new\s*\([^)]*\bMODE_ECB\b|\bCipher(?:\.getInstance)?\s*\(\s*["'`]AES\/ECB/i;
/** `createCipheriv(algo, key, <string|Buffer.from("…") literal>)` — a constant IV instead of a fresh random one. */
const STATIC_IV = /\bcreateCipheriv\s*\(\s*[^,]+,\s*[^,]+,\s*(?:Buffer\.from\(\s*)?["'`][^"'`]{6,}["'`]/;
const SKIP_FILE = /(?:^|\/)(?:test|tests|__tests__|fixtures?)\/|\.test\.|\.spec\./;

export const sec28WeakCipher = defineRule(
  { id: "SEC-28", pillar: "SECURITY", severity: "HIGH", title: "Weak Symmetric Encryption (ECB Mode or Static IV)" },
  (ctx, emit) => {
    for (const file of ctx.files.all) {
      if (!/\.[mc]?[tj]sx?$|\.py$/.test(file) || SKIP_FILE.test(file)) continue;
      const ci = ctx.getCode(file);
      if (!/createCipher|MODE_ECB|AES\//.test(ci.noComments)) continue;
      const seen = new Set<number>();
      const flag = (re: RegExp, what: string, fix: string) => {
        for (const m of ci.findAll(re, "noComments")) {
          const line = ci.lineOf(m.index);
          if (seen.has(line)) continue;
          seen.add(line);
          emit({
            file,
            line,
            evidence: `${what}\n${ci.snippet(m.index, { after: 0 })}`,
            impact:
              "The encryption is reversible-in-structure: ECB reveals repeated plaintext blocks, and a reused IV/nonce lets an attacker recover plaintext (and forge data under GCM). Encrypted PII/tokens aren't actually protected.",
            agentRemediationPrompt: `In ${file}:${line}, ${fix}`,
          });
        }
      };
      flag(
        ECB,
        "ECB mode encryption",
        "use an authenticated mode with a fresh random IV: `crypto.createCipheriv('aes-256-gcm', key, crypto.randomBytes(12))` (store the IV + auth tag alongside the ciphertext).",
      );
      flag(
        STATIC_IV,
        "static/hardcoded IV",
        "generate a fresh IV per message with `crypto.randomBytes(12)` (never a constant) and prepend it to the ciphertext.",
      );
    }
  },
);
