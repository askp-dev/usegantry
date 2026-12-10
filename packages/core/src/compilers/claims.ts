/**
 * Policy claims (security/privacy promises in legal docs and marketing pages) mapped to what in the scan contradicts them.
 * LEG-12 reads other rules' findings, so it runs as a post-pass (`after` in the rule registry).
 */
import { vendorById } from "../context/knowledge";
import type { Finding, RepoContext } from "../context/types";
import { readAttestation } from "../rules/attest-helpers";

interface PolicyClaim {
  id: string;
  label: string;
  re: RegExp;
  /** Rule ids whose findings can contradict the claim. */
  rules: string[];
  /** Human-readable contradictions (empty = the claim holds as far as the scan can tell). */
  contradictions: (ctx: RepoContext, prior: Finding[]) => string[];
}

const fromRules = (prior: Finding[], ids: string[], filter: (f: Finding) => boolean = () => true) =>
  prior.filter((f) => ids.includes(f.ruleId) && filter(f)).map((f) => `${f.ruleId} ${f.file}:${f.line} ${f.evidence.split("\n")[0].slice(0, 120)}`);

const PASSWORD_COLUMN = /^(?:password|passwd|pwd|pass|plain_?password|user_?password)$/i;
const HASHING = /\b(?:bcrypt|bcryptjs|argon2|@node-rs\/argon2|@node-rs\/bcrypt|scrypt|passlib|pbkdf2|hashPassword|hash_password|Bun\.password)\b/;

export const POLICY_CLAIMS: PolicyClaim[] = [
  {
    id: "encrypted-at-rest",
    label: "data is encrypted at rest",
    re: /encrypt\w*[^.\n]{0,40}\bat[- ]rest\b|\bat[- ]rest encryption/i,
    rules: ["IAC-04", "PRIV-03"],
    contradictions: (_ctx, prior) => fromRules(prior, ["IAC-04", "PRIV-03"]),
  },
  {
    id: "encrypted-in-transit",
    label: "data is encrypted in transit",
    re: /encrypt\w*[^.\n]{0,40}\bin[- ]transit\b|\b(?:TLS|HTTPS)\b[^.\n]{0,30}\b(?:everywhere|for all|on all|every connection)/i,
    rules: ["SEC-22"],
    contradictions: (_ctx, prior) => fromRules(prior, ["SEC-22"]),
  },
  {
    id: "no-plaintext-passwords",
    label: "we never store passwords",
    re: /(?:never|do not|don't|won't|will not)\s+(?:store|keep|save|retain|see)\s+(?:your\s+)?(?:plain[- ]?text\s+)?passwords?/i,
    rules: ["PRIV-03"],
    contradictions: (ctx, prior) => {
      const out = fromRules(prior, ["PRIV-03"], (f) => /passw/i.test(f.evidence));
      const hashed =
        [...ctx.dependencies.keys()].some((n) => HASHING.test(n)) || ctx.files.serverRoutesAndActions.some((f) => HASHING.test(ctx.getCode(f).masked));
      for (const t of ctx.dbTables.values())
        for (const c of t.columns)
          if (PASSWORD_COLUMN.test(c.name) && !hashed)
            out.push(`${t.name}.${c.name} column (${t.file}:${t.line}) with no password hashing library in the repo`);
      return out;
    },
  },
  {
    id: "no-ai-sharing",
    label: "we don't share data with AI providers",
    re: /(?:never|do not|don't|won't|will not)\s+(?:share|send|sell|disclose|provide|pass)\s+(?:your\s+)?(?:personal\s+|customer\s+)?(?:data|information|content)\s+(?:with|to)\s+(?:any\s+)?(?:third[- ]party\s+)?(?:AI|artificial intelligence|LLM|large language|machine[- ]learning|model)/i,
    rules: [],
    contradictions: (ctx) =>
      ctx.detectedSubprocessors
        .filter((s) => /^AI|LLM|Inference/i.test(s.category))
        .map((s) => `${s.entityName} (${s.category}) is called from the code via ${s.detectedVia ?? s.pkg}`),
  },
  {
    id: "no-ai-training",
    label: "your data is never used to train AI",
    re: /(?:never|not|won't|will not|don't|do not)\s+(?:be\s+)?(?:use[ds]?|shared?)\b[^.\n]{0,60}\bto\s+train|\b(?:no|never)\s+(?:AI\s+|model\s+)?training\s+on\s+(?:your|customer)/i,
    rules: [],
    contradictions: (ctx) =>
      ctx.detectedSubprocessors
        .filter((s) => vendorById(s.id)?.trainsOnData === true)
        .map((s) => `${s.entityName} trains on API inputs by default (subprocessor map), detected via ${s.detectedVia ?? s.pkg}`),
  },
  {
    id: "soc2",
    label: "SOC 2 compliant",
    re: /\bSOC\s?2\b(?:\s+Type\s+(?:II|I|1|2))?[^.\n]{0,40}\b(?:compliant|compliance|certified|certification|audited|attested|report)\b|(?:we are|we're|is)\s+SOC\s?2/i,
    rules: [],
    contradictions: (ctx) => {
      const a = readAttestation(ctx, "soc2");
      return a.status === "ok" ? [] : [`no current SOC 2 report on record (${a.evidence})`];
    },
  },
];

/** Every rule id a claim reads (LEG-12's `after`). */
export const CLAIM_RULES = [...new Set(POLICY_CLAIMS.flatMap((c) => c.rules))];
