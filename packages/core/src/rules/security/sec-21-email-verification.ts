import { parseToml } from "../../context/toml";
import { defineRule, lineAt } from "../helpers";

const VERIFIED_READ_RE =
  /\bemail_?[Vv]erified\b|\bemailVerified\b|\bemail_confirmed_at\b|\bemailConfirmed\w*\b|\bconfirmed_at\b|\bisVerified\b|\bis_verified\b|\bverifiedAt\b|\bverified_at\b/;

export const sec21EmailVerification = defineRule(
  { id: "SEC-21", pillar: "SECURITY", severity: "MEDIUM", title: "Email Verification Not Enforced" },
  (ctx, emit) => {
    const fix = (file: string, line: number, what: string) => `In ${file}:${line}, ${what}, and block sign-in (or any write) until the address is confirmed.`;

    // Supabase: [auth.email] enable_confirmations = false
    for (const file of ctx.files.all.filter((f) => /(?:^|\/)supabase\/config\.toml$/.test(f))) {
      const text = ctx.getText(file);
      const auth = (parseToml(text)?.auth as Record<string, any> | undefined)?.email;
      if (auth?.enable_confirmations !== false) continue;
      const line = lineAt(text, Math.max(0, text.search(/enable_confirmations\s*=\s*false/)));
      emit({
        file,
        line,
        evidence: "[auth.email] enable_confirmations = false",
        impact:
          "Supabase signs users in without confirming their email, so anyone can register with someone else's address, abuse invites or trials, and pass your 'verified customer' checks.",
        agentRemediationPrompt: fix(
          file,
          line,
          "set `enable_confirmations = true` under `[auth.email]` (and turn on 'Confirm email' in the Supabase dashboard for the hosted project)",
        ),
      });
    }

    for (const file of ctx.files.all) {
      if (!/\.(?:[mc]?[tj]sx?)$/.test(file) || ctx.files.frontendComponents.includes(file)) continue;
      const ci = ctx.getCode(file);
      if (!/Credentials|requireEmailVerification/.test(ci.masked)) continue;
      // Better-auth / Lucia: requireEmailVerification: false
      for (const m of ci.findAll(/\brequireEmailVerification\s*:\s*false\b/g)) {
        const line = ci.lineOf(m.index);
        emit({
          file,
          line,
          evidence: ci.snippet(m.index, { after: 0 }),
          impact: "Accounts work before the email is confirmed, so signups with other people's addresses get full access.",
          agentRemediationPrompt: fix(
            file,
            line,
            "set `requireEmailVerification: true` in `emailAndPassword` and configure `emailVerification.sendVerificationEmail`",
          ),
        });
      }
      // NextAuth / Auth.js credentials provider whose authorize() never looks at the verified flag.
      for (const call of ci.calls(/\b(?:CredentialsProvider|Credentials)/)) {
        const authz = ci.functions().find((f) => f.name === "authorize" && f.start > call.openParen && f.bodyEnd <= call.closeParen);
        const body = authz ? ci.slice(authz.bodyStart, authz.bodyEnd, "masked") : ci.slice(call.openParen, call.closeParen, "masked");
        if (!/authorize/.test(ci.slice(call.openParen, call.closeParen, "masked")) || VERIFIED_READ_RE.test(body)) continue;
        const line = ci.lineOf(authz?.start ?? call.start);
        emit({
          file,
          line,
          evidence: `credentials provider authorize() never checks emailVerified\n${ci.snippet(authz?.start ?? call.start, { after: 0 })}`,
          impact: "Users can sign in with a password before proving they own the email, so attackers can squat other people's addresses.",
          agentRemediationPrompt: fix(
            file,
            line,
            "after loading the user in `authorize`, `if (!user.emailVerified) return null;` (or throw a 'verify your email' error)",
          ),
        });
      }
    }
  },
);
