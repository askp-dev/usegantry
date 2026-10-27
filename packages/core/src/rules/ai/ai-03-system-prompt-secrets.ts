import { SECRET_PATTERNS } from "../../context/patterns";
import { defineRule, redact } from "../helpers";
import { declStart, llmSites } from "../llm-sites";

/** Env vars a prompt may legitimately mention (no secrets, no internal topology). */
const BENIGN_ENV = /^(?:NODE_ENV|VERCEL_ENV|NEXT_PUBLIC_\w+|PUBLIC_\w+|VITE_\w+|APP_NAME|SITE_NAME|TZ)$/;
const INTERNAL_HOST_RE =
  /\b(?:[\w-]+\.)+(?:internal|local|corp|lan|intranet|svc\.cluster\.local)\b|\blocalhost:\d+|\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b|\badmin\.[\w-]+\.\w+\/|\binternal-api\b/i;
const OBSCURITY_RE =
  /\b(?:do not|don'?t|never)\s+(?:reveal|disclose|share|repeat|mention|output|tell (?:the )?users?(?: about)?)\b[^`"']{0,40}\b(?:prompt|instructions?|key|password|secret|rules|this)|\bkeep (?:this|these|it) (?:secret|confidential|hidden)\b/i;
/** A DB read whose filter isn't keyed on the caller. */
const DB_READ_RE = /\.(?:findMany|findFirst|findUnique|select|query|all)\s*\(/;
const CALLER_SCOPE_RE = /\b(?:userId|user_id|ownerId|owner_id|orgId|org_id|tenantId|tenant_id|session\.user|user\.id|auth\.uid|currentUser)\b/;

export const ai03SystemPromptSecrets = defineRule(
  { id: "AI-03", pillar: "SECURITY", severity: "HIGH", title: "Secrets or Private Data in System Prompts" },
  (ctx, emit) => {
    const seen = new Set<string>();
    for (const s of llmSites(ctx)) {
      if (!s.system) continue;
      const issues: string[] = [];
      for (const p of SECRET_PATTERNS) {
        const m = p.re.exec(s.system);
        if (m) issues.push(`${p.name} literal (${redact(m[0])})`);
      }
      for (const m of s.system.matchAll(/\$\{\s*(?:process\.env\.|import\.meta\.env\.)([A-Z0-9_]+)/g))
        if (!BENIGN_ENV.test(m[1])) issues.push(`\`process.env.${m[1]}\` interpolated`);
      const host = INTERNAL_HOST_RE.exec(s.system);
      if (host) issues.push(`internal host \`${host[0]}\``);
      // Interpolated names that hold rows read without a caller filter.
      for (const m of s.system.matchAll(/\$\{\s*(?:JSON\.stringify\(\s*)?([A-Za-z_$][\w$]*)/g)) {
        const at = declStart(s.ci, m[1], s.fn);
        if (at == null) continue;
        const rhs = s.ci.slice(at, s.ci.masked.indexOf("\n", at), "noComments");
        const open = s.ci.masked.indexOf("(", at);
        const call = open > 0 && open < at + rhs.length ? s.ci.slice(at, s.ci.matchClose(open) + 1, "noComments") : rhs;
        if (DB_READ_RE.test(call) && !CALLER_SCOPE_RE.test(call)) issues.push(`\`${m[1]}\` = an unscoped DB read (other users' rows)`);
      }
      const obscure = OBSCURITY_RE.exec(s.system);
      if (obscure) issues.push(`relies on "${obscure[0]}" (prompts are extractable)`);
      if (!issues.length) continue;
      const key = `${s.file}:${s.call.line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      emit({
        file: s.file,
        line: s.call.line,
        evidence: `${s.ci.snippet(s.call.start, { after: 0 })}  // system prompt: ${issues.join("; ")}`,
        impact: `The system prompt carries ${issues.join(", ")}. System prompts are not secret: users extract them with a few lines of prompt injection, so anything in them should be treated as published (OWASP LLM07: system prompt leakage).`,
        agentRemediationPrompt: `In ${s.file}:${s.call.line}, keep the system prompt free of secrets, internal URLs and other users' data: call internal services from a tool or server code instead of describing them, pass only the caller's own rows (filtered by \`userId\`), and enforce rules in code rather than with "do not reveal" instructions.`,
      });
    }
  },
);
