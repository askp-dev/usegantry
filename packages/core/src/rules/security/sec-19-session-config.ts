import { SECRET_PLACEHOLDER_RE } from "../../context/patterns";
import { defineRule, redact } from "../helpers";
import { sessionFacts } from "../session";

const JWT_SECRET_KEY = /^(?:JWT_SECRET|JWT_SIGNING_KEY|NEXTAUTH_SECRET|AUTH_SECRET|SESSION_SECRET|COOKIE_SECRET|IRON_SESSION_PASSWORD|SECRET_KEY)$/;

export const sec19SessionConfig = defineRule(
  { id: "SEC-19", pillar: "SECURITY", severity: "HIGH", title: "Insecure Session Cookie or Token Configuration" },
  (ctx, emit) => {
    // Hand-set auth cookies without httpOnly / secure / sameSite.
    for (const s of sessionFacts(ctx).setters) {
      const o = s.options;
      const missing = [
        !/httpOnly\s*:\s*true|httponly\s*=\s*True|\bHttpOnly\b/i.test(o) && "httpOnly",
        !/secure\s*:\s*(?!false)|secure\s*=\s*True|;\s*Secure\b/i.test(o) && "secure",
        !/sameSite\s*:\s*["'`]?(?:strict|lax)|samesite\s*=\s*["'](?:strict|lax)/i.test(o) && "sameSite (Lax/Strict)",
      ].filter(Boolean);
      if (!missing.length) continue;
      emit({
        file: s.file,
        line: s.line,
        evidence: `\`${s.name}\` cookie set without ${missing.join(", ")}\n${s.evidence}`,
        impact:
          `The \`${s.name}\` cookie carries the login. ${missing.includes("httpOnly") ? "Without httpOnly any XSS can read and exfiltrate it; " : ""}${missing.includes("secure") ? "without secure it is sent over plain HTTP; " : ""}${missing.includes("sameSite (Lax/Strict)") ? "without SameSite other sites can ride it (CSRF)." : ""}`.trim(),
        agentRemediationPrompt: `In ${s.file}:${s.line}, pass \`{ httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 7 }\` as the cookie options.`,
      });
    }

    for (const file of ctx.files.all) {
      if (!/\.(?:[mc]?[tj]sx?|py)$/.test(file) || /(?:^|\/)(?:test|tests|__tests__)\/|\.test\.|\.spec\./.test(file)) continue;
      const ci = ctx.getCode(file);
      if (!/jwt|jose|NextAuth|authOptions/i.test(ci.masked)) continue;
      const text = ci.noComments;
      const hit = (re: RegExp, what: string, impact: string, fix: string) => {
        for (const m of ci.findAll(re, "noComments")) {
          const line = ci.lineOf(m.index);
          emit({ file, line, evidence: `${what}\n${ci.snippet(m.index, { after: 0 })}`, impact, agentRemediationPrompt: `In ${file}:${line}, ${fix}` });
        }
      };
      // `jwt.decode` trusted with no verify anywhere in the same file.
      if (!/\bjwt\.verify\s*\(|\bjwtVerify\s*\(|\bverify\s*\(|\bjwt\.decode\s*\([^)]*(?:key|secret)/.test(text))
        hit(
          /\bjwt\.decode\s*\(|\bjwtDecode\s*\(|\bdecodeJwt\s*\(/g,
          "JWT decoded without signature verification",
          "Decoding a JWT does not check its signature. Anyone can forge a token with any user id or role and the app will trust it.",
          'use `jwt.verify(token, secret, { algorithms: ["HS256"] })` (jsonwebtoken) or `jwtVerify` (jose) and only read claims from the verified result.',
        );
      hit(
        /algorithms?\s*[:=]\s*\[?\s*["']none["']/gi,
        "JWT algorithm `none` accepted",
        "With `alg: none` a token needs no signature at all, so anyone can mint valid sessions.",
        'restrict verification to a real algorithm, e.g. `algorithms: ["HS256"]` (or RS256 with the public key).',
      );
      hit(
        /verify_signature["']?\s*:\s*False|\bverify\s*=\s*False(?=[^\n]*jwt)|jwt\.decode\([^)]*verify\s*=\s*False/g,
        "JWT signature verification disabled",
        "Turning off signature verification means forged tokens are accepted as real logins.",
        'remove `verify_signature: False` / `verify=False` and pass the key and `algorithms=["HS256"]` to `jwt.decode`.',
      );
      // Literal signing secrets: `jwt.sign(payload, "secret")`, `secret: "…"` in NextAuth options.
      for (const m of ci.findAll(
        /\bjwt\.(?:sign|verify)\s*\([^,]+,\s*(["'`])([^"'`]*)\1|\bsecret\s*:\s*(["'`])([^"'`]*)\3|new\s+TextEncoder\(\)\.encode\(\s*(["'`])([^"'`]*)\5/g,
        "noComments",
      )) {
        const value = m[2] ?? m[4] ?? m[6] ?? "";
        if (!value || /process\.env|\$\{/.test(m[0])) continue;
        const line = ci.lineOf(m.index);
        emit({
          file,
          line,
          evidence: `hardcoded signing secret (${redact(value)})`,
          impact: "The token signing secret is in the source, so anyone with the repo (or a leaked bundle) can sign valid sessions for any user.",
          agentRemediationPrompt: `In ${file}:${line}, read the secret from the environment (\`process.env.AUTH_SECRET\`), generate it with \`openssl rand -base64 32\`, and rotate the old value.`,
        });
      }
      // NextAuth config with no secret and no env secret.
      if (
        /\bNextAuth\s*\(|\bauthOptions\b|:\s*(?:Next)?AuthOptions\b|\bNextAuthConfig\b/.test(text) &&
        !/\bsecret\s*:/.test(text) &&
        !ctx.env.some((e) => /^(?:NEXTAUTH_SECRET|AUTH_SECRET)$/.test(e.key))
      ) {
        const at = ci.indexOf(/\bNextAuth\s*\(|\bauthOptions\b|\bNextAuthConfig\b/);
        const line = ci.lineOf(Math.max(0, at));
        emit({
          file,
          line,
          evidence: "NextAuth config has no `secret` and no NEXTAUTH_SECRET/AUTH_SECRET is defined",
          impact: "Without a secret NextAuth cannot sign or encrypt session tokens reliably; deployments fail or fall back to a predictable key.",
          agentRemediationPrompt: `In ${file}:${line}, add \`secret: process.env.AUTH_SECRET\` to the NextAuth options and add AUTH_SECRET (from \`openssl rand -base64 32\`) to .env.example and your host's env.`,
        });
      }
    }

    // Short signing secrets in env files (never echo the value).
    for (const e of ctx.env) {
      if (!JWT_SECRET_KEY.test(e.key) || !e.value || SECRET_PLACEHOLDER_RE.test(e.value) || e.value.length >= 32) continue;
      emit({
        file: e.file,
        line: e.line,
        evidence: `${e.key} is ${e.value.length} characters (minimum 32)`,
        impact: `A ${e.value.length}-character signing secret can be brute-forced offline from any issued token, letting attackers forge sessions.`,
        agentRemediationPrompt: `In ${e.file}:${e.line}, replace ${e.key} with a random value of at least 32 bytes (\`openssl rand -base64 32\`) and rotate it everywhere it is deployed.`,
      });
    }
  },
);
