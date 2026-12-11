import { defineRule } from "../helpers";

/** A password run through a fast, general-purpose hash (MD5/SHA-1/SHA-2) — or no hash at all — is crackable at
 * billions of guesses/second once the table leaks. Passwords need a slow, salted KDF (bcrypt/scrypt/argon2). This
 * fires on `createHash("md5"|"sha1"|"sha256"|…)` / `md5(…)` / `sha256(…)` used in a password context. Hashing a
 * reset token or an API key with SHA-256 is fine, so a password keyword must be nearby. */
const FAST_HASH = /\bcreateHash\s*\(\s*["'`](?:md5|sha-?1|sha-?256|sha-?224)["'`]|\b(?:md5|sha1|sha256)\s*\(/gi;
const PW_CONTEXT = /pass(?:word|wd|phrase)|\bpwd\b/i;
const SKIP_FILE = /(?:^|\/)(?:test|tests|__tests__|fixtures?)\/|\.test\.|\.spec\./;

export const sec25PasswordHash = defineRule(
  { id: "SEC-25", pillar: "SECURITY", severity: "HIGH", title: "Password Stored With a Fast / Broken Hash" },
  (ctx, emit) => {
    for (const file of ctx.files.all) {
      if (!/\.[mc]?[tj]sx?$/.test(file) || SKIP_FILE.test(file)) continue;
      const ci = ctx.getCode(file);
      if (!/createHash|md5|sha1|sha256/i.test(ci.noComments) || !PW_CONTEXT.test(ci.noComments)) continue;
      for (const m of ci.findAll(FAST_HASH, "noComments")) {
        // The value being hashed must itself be password-ish — hashing a reset token or file with SHA-256 is fine.
        const tail = ci.slice(m.index, Math.min(ci.text.length, m.index + 90), "noComments");
        const input = /\.update\s*\(\s*([^)]*)\)/.exec(tail)?.[1] ?? /^(?:md5|sha1|sha256)\s*\(\s*([^),]*)/i.exec(tail)?.[1] ?? "";
        if (!PW_CONTEXT.test(input)) continue;
        const line = ci.lineOf(m.index);
        emit({
          file,
          line,
          evidence: `fast hash used on a password\n${ci.snippet(m.index, { after: 0 })}`,
          impact:
            "A general-purpose hash (MD5/SHA-1/SHA-2) is designed to be fast, so a leaked password table can be brute-forced at billions of guesses per second — unsalted hashes also fall to rainbow tables instantly.",
          agentRemediationPrompt: `In ${file}:${line}, hash passwords with a slow, salted KDF instead: \`await bcrypt.hash(password, 12)\`, \`argon2.hash(password)\`, or Node \`scrypt\`. Verify with the library's \`compare\`, and migrate existing rows on next login.`,
        });
      }
    }
  },
);
