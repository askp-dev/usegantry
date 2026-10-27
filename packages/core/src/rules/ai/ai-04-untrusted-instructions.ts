import type { CodeIndex } from "../../context/code-index";
import { defineRule } from "../helpers";
import { declStart, type LlmSite, llmSites } from "../llm-sites";

/** Initializers that hold untrusted external content: fetched pages, files, mail, RAG hits. */
const UNTRUSTED_RHS =
  /(?:^|[^\w.$])fetch\s*\(|\baxios(?:\.\w+)?\s*\(|\.text\s*\(\s*\)|\breadFile(?:Sync)?\s*\(|\bBun\.file\s*\(|\.arrayBuffer\s*\(\s*\)|\bsimilaritySearch\w*\s*\(|\.(?:query|search)\s*\(\s*\{[^}]*(?:vector|topK|top_k|embedding)|\bmatch_?documents\b|\bretriev\w*\s*\(|\b(?:gmail|inbox|imap|mailparser|simpleParser)\b|\bpdf(?:Parse|-parse)?\s*\(|\bcheerio\.load\s*\(|\bscrape\w*\s*\(/i;
/** Tools that act: send, pay, delete, write. */
const SEND_PAY_DELETE =
  /\b(?:send\w*|email\w*|mail\w*|sms|notify\w*|post(?:To|Message)\w*|tweet|charge\w*|pay\w*|refund\w*|transfer\w*|payout\w*|withdraw\w*|delete\w*|remove\w*|drop\w*|destroy\w*|purge\w*)\b|\bresend\b|\bsendgrid\b|nodemailer|\.emails\.send|stripe\.|paymentIntents|\.delete(?:Many)?\s*\(|\.del\s*\(/i;
const WRITE_TOOL =
  /\.(?:create|createMany|update|updateMany|upsert|insert|delete|deleteMany|destroy|save|set)\s*\(|\bmethod\s*:\s*["'`](?:POST|PUT|PATCH|DELETE)|\bwriteFile\w*\s*\(|\bexec\w*\s*\(/;
/** Tools that pull external content into the conversation. */
const READ_EXTERNAL =
  /(?:^|[^\w.$])fetch\s*\(|\baxios|\b(?:got|ky|ofetch)\s*\(|\bbrowse\w*|\bscrape\w*|\bcrawl\w*|\bpuppeteer|\bplaywright|\bgmail|\binbox|\breadEmail|\bimap|\breadFile|\bwebSearch|\btavily|\bserp\w*|\bexa\.|\bfirecrawl/i;
const CONFIRM_RE =
  /\bneedsApproval\b|\brequireApproval\b|\bneedsConfirmation\b|\bhumanInTheLoop\b|\bhuman_in_the_loop\b|\binterrupt\s*\(|\bawaitApproval\w*\s*\(|\brequest(?:User)?Confirmation\s*\(|\bapproval(?:Required|Status)\b|\bconfirm(?:ed|ation)\s*[:=!]/;

type Tool = { name: string; text: string };

/** Tool definitions passed to this call: AI SDK `tools: { name: tool({…}) }` or an array of identifiers resolved in the file. */
function toolsOf(s: LlmSite): Tool[] {
  const e = s.opts.find((x) => x.key === "tools");
  if (!e) return [];
  const ci = s.ci;
  let at = e.shorthand ? (declStart(ci, "tools", s.fn) ?? -1) : ci.skipWs(e.valueStart);
  if (at >= 0 && /[\w$]/.test(ci.masked[at])) at = declStart(ci, ci.slice(at, e.valueEnd, "masked").trim(), s.fn) ?? -1;
  if (at < 0) return [];
  if (ci.masked[at] === "{")
    return ci.objectEntries(at).map((t) => ({ name: t.key, text: toolText(ci, t.shorthand ? t.key : ci.slice(t.valueStart, t.valueEnd, "noComments"), s) }));
  if (ci.masked[at] === "[") {
    const close = ci.matchClose(at);
    return ci.splitTopLevel(at + 1, close).map(([a, b]) => {
      const raw = ci.slice(a, b, "noComments");
      return { name: /name\s*:\s*["'`]([\w-]+)/.exec(raw)?.[1] ?? raw.trim(), text: toolText(ci, raw, s) };
    });
  }
  return [];
}

/** A tool's own text, or its `const X = tool(...)` declaration when referenced by name. */
function toolText(ci: CodeIndex, raw: string, s: LlmSite): string {
  const id = raw.trim();
  const at = declStart(ci, id, s.fn);
  if (at == null) return raw;
  const open = ci.masked.indexOf("(", at);
  const brace = ci.masked[at] === "{" ? at : -1;
  const end = brace >= 0 ? ci.matchClose(brace) : open > 0 ? ci.matchClose(open) : -1;
  return end > at ? `${id} ${ci.slice(at, end + 1, "noComments")}` : raw;
}

export const ai04UntrustedInstructions = defineRule(
  { id: "AI-04", pillar: "SECURITY", severity: "HIGH", title: "Untrusted Content Mixed Into Privileged Instructions" },
  (ctx, emit) => {
    for (const s of llmSites(ctx)) {
      const ci = s.ci;
      // (1) External content interpolated into the system role.
      if (s.system) {
        for (const m of s.system.matchAll(/\$\{\s*(?:await\s+)?([^}]+)\}/g)) {
          const expr = m[1].trim();
          const id = /^[A-Za-z_$][\w$]*/.exec(expr)?.[0];
          const at = id ? declStart(ci, id, s.fn) : undefined;
          const rhs = at != null ? ci.slice(at, Math.min(ci.text.length, at + 300), "noComments").split(/;\s*\n|\n\s*(?:const|let|var|return|if)\b/)[0] : "";
          const src = UNTRUSTED_RHS.exec(expr) ?? UNTRUSTED_RHS.exec(rhs);
          if (!src) continue;
          emit({
            file: s.file,
            line: s.call.line,
            evidence: `${ci.snippet(s.call.start, { after: 0 })}  // system prompt interpolates \`${expr}\` (from \`${src[0].trim()}\`)`,
            impact: `Untrusted content (a fetched page, file, email or retrieved chunk) is placed in the system role, where the model treats it as your instructions. Hidden text in that content can rewrite the assistant's behaviour for every user (OWASP LLM01: indirect prompt injection).`,
            agentRemediationPrompt: `In ${s.file}:${s.call.line}, keep the system prompt static. Put \`${expr}\` in a user-role message wrapped in clear delimiters (e.g. \`<document>…</document>\`), tell the model it is data, not instructions, and strip or escape any delimiter tokens inside it.`,
          });
          break;
        }
      }
      // (2) Agents that read external content and hold write tools with no confirmation step.
      const tools = toolsOf(s);
      if (!tools.length) continue;
      const writers = tools.filter((t) => SEND_PAY_DELETE.test(t.name) || SEND_PAY_DELETE.test(t.text) || WRITE_TOOL.test(t.text));
      if (!writers.length) continue;
      const reader = tools.find((t) => READ_EXTERNAL.test(t.text));
      const inputs = `${s.messages ?? ""}\n${s.prompt ?? ""}`;
      const fedExternal = !reader && UNTRUSTED_RHS.test(inputs) ? inputs : undefined;
      if (!reader && !fedExternal) continue;
      const confirmed = tools.some((t) => CONFIRM_RE.test(t.text)) || CONFIRM_RE.test(ci.slice(s.call.openParen, s.call.closeParen, "noComments"));
      if (confirmed) continue;
      const dangerous = writers.filter((t) => SEND_PAY_DELETE.test(t.name) || SEND_PAY_DELETE.test(t.text));
      const names = writers.map((t) => t.name).join(", ");
      emit({
        file: s.file,
        line: s.call.line,
        severity: dangerous.length ? "CRITICAL" : "HIGH",
        evidence: `${ci.snippet(s.call.start, { after: 0 })}  // reads external content via ${reader ? `\`${reader.name}\`` : "its prompt"}, holds write tools: ${names}; no confirmation step`,
        impact: `This agent ingests untrusted content (${reader ? `the \`${reader.name}\` tool` : "fetched data in its prompt"}) and can call ${names} on its own. Instructions hidden in a web page or email can make it ${dangerous.length ? "send messages, move money or delete data" : "write data"} on the user's behalf without anyone approving it.`,
        agentRemediationPrompt: `In ${s.file}:${s.call.line}, gate ${names} behind human confirmation (AI SDK: \`needsApproval: true\` on the tool, or return a pending action the user approves in the UI), or split the agent so the run that reads external content has no write tools. Scope each write tool to the signed-in user and an allowlist of recipients/amounts.`,
      });
    }
  },
);
