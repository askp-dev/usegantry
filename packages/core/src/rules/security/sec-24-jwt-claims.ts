import { defineRule } from "../helpers";

/** Verifying a JWT's signature without also pinning `audience`/`issuer` means a correctly-signed token minted for a
 * different service (or a different purpose) is accepted. This finds `jwt.verify(...)` (jsonwebtoken) and
 * `jwtVerify(...)` (jose) calls whose options don't constrain the claims. */
const VERIFY = /\bjwt\.verify\s*\(|\bjwtVerify\s*\(/g;
const CLAIM_OPT = /\b(?:audience|issuer|aud|iss)\b/;
const SKIP_FILE = /(?:^|\/)(?:test|tests|__tests__|fixtures?)\/|\.test\.|\.spec\./;

export const sec24JwtClaims = defineRule(
  { id: "SEC-24", pillar: "SECURITY", severity: "HIGH", title: "JWT Verified Without Audience / Issuer Pinning" },
  (ctx, emit) => {
    for (const file of ctx.files.all) {
      if (!/\.[mc]?[tj]sx?$/.test(file) || SKIP_FILE.test(file)) continue;
      const ci = ctx.getCode(file);
      if (!/jwt\.verify|jwtVerify/.test(ci.noComments)) continue;
      for (const m of ci.findAll(VERIFY, "noComments")) {
        // Look at the call's argument window; a nested options object is cheap to scan for the claim keys.
        const window = ci.slice(m.index, Math.min(ci.text.length, m.index + 260), "noComments");
        if (CLAIM_OPT.test(window)) continue;
        const line = ci.lineOf(m.index);
        emit({
          file,
          line,
          evidence: `JWT verified without audience/issuer\n${ci.snippet(m.index, { after: 0 })}`,
          impact:
            "The signature is checked but the claims aren't: a token signed with the same secret/key but minted for another service, tenant or purpose (an ID token used as an access token) is accepted, so one component's token grants access to this one.",
          agentRemediationPrompt: `In ${file}:${line}, pass \`{ audience: "<this-api>", issuer: "<your-issuer>" }\` to the verify call (jsonwebtoken \`jwt.verify(token, key, { audience, issuer })\`, jose \`jwtVerify(token, key, { audience, issuer })\`) and reject tokens whose \`typ\`/purpose doesn't match.`,
        });
      }
    }
  },
);
