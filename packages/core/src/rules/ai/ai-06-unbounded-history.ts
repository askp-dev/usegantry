import { defineRule } from "../helpers";
import { llmSites } from "../llm-sites";
import { REQUEST_SOURCE_RE, taintedNames } from "../taint";

/** Stored conversation history loaded for the prompt. */
const HISTORY_READ_RE =
  /\b(?:messages?|chatMessages?|history|conversation\w*|turns?|chat_messages)\b\s*\.\s*(?:findMany|findAll|select|all)\s*\(|\.from\(\s*["'`](?:messages|chat_messages|conversation\w*|history|turns)["'`]\s*\)\s*\.\s*select|\b(?:getHistory|loadHistory|getMessages|loadMessages|getConversation)\w*\s*\(/;
/** Anything that bounds what is sent: slicing, summarising, counting tokens, a size check or a schema max. */
const BUDGET_RE =
  /\.slice\s*\(|\.splice\s*\(|\.at\s*\(\s*-|\btrimMessages\b|\bprune\w*\s*\(|\btruncat\w*\s*\(|\bsummari[sz]\w*\s*\(|\bcountTokens\b|\bcount_tokens\b|\btiktoken\b|\bencoding_for_model\b|\bget_encoding\b|\bgpt-tokenizer\b|\bjs-tiktoken\b|\.length\s*(?:>|>=|<|<=)\s*(?:\d|[A-Z_]{3,})|\.max\s*\(\s*\d|\b(?:take|limit|last)\s*:\s*(?:\d|[A-Z_]{3,})|\bMAX_\w*(?:MESSAGES|TURNS|HISTORY|TOKENS|CHARS|INPUT)\w*\b|\bcontent-length\b/i;

export const ai06UnboundedHistory = defineRule(
  { id: "AI-06", pillar: "FINOPS_OPS", severity: "HIGH", title: "Conversation History Grows With No Token Budget" },
  (ctx, emit) => {
    for (const s of llmSites(ctx)) {
      if (!s.messages || !s.fn) continue;
      const { ci, fn } = s;
      const a = fn.bodyStart;
      const body = ci.slice(a, s.call.start, "noComments");
      // Every schema parse is a pass-through here: only an explicit bound counts.
      const tainted = taintedNames(ci, a, s.call.start, { sanitizers: /(?!)/ });
      const fromHistory = new Set<string>();
      for (const m of body.matchAll(/\b(?:const|let|var)\s+(\{[^}]*\}|[\w$]+)\s*(?::[^=\n]+)?=\s*([^;\n]+)/g))
        if (HISTORY_READ_RE.test(m[2])) for (const n of m[1].replace(/[\w$]+\s*:/g, "").match(/[A-Za-z_$][\w$]*/g) ?? []) fromHistory.add(n);
      // A literal array of fixed turns is bounded; only spread-in history (`[...history, msg]`) or a passed-through array grows.
      const passed = s.messages.trim().startsWith("[") ? [...s.messages.matchAll(/\.\.\.\s*([\w$.]+)/g)].map((m) => m[1]).join(" ") : s.messages;
      const ids = new Set(passed.match(/[A-Za-z_$][\w$]*/g) ?? []);
      const reqName = [...ids].find((n) => tainted.has(n));
      const histName = [...ids].find((n) => fromHistory.has(n));
      const direct = REQUEST_SOURCE_RE.exec(passed)?.[0];
      const origin = (reqName ?? direct) ? "the request body" : histName ? "the database" : undefined;
      if (!origin) continue;
      if (BUDGET_RE.test(body) || BUDGET_RE.test(s.messages)) continue;
      const via = reqName ?? direct ?? histName;
      emit({
        file: s.file,
        line: s.call.line,
        evidence: `${ci.snippet(s.call.start, { after: 0 })}  // messages \`${via}\` from ${origin}, no slice / token count / size check`,
        impact: `The full \`messages\` array from ${origin} goes to the model on every turn. Input cost grows with the square of the conversation length, and a client can post a multi-megabyte history to bill your account for the model's whole context window on each request.`,
        agentRemediationPrompt: `In ${s.file}:${s.call.line}, bound the history before the call: validate the body with \`z.array(Message).max(50)\` and a per-message \`content\` length cap, keep only the last N turns (\`messages.slice(-20)\`) or summarise older ones, and reject requests whose token count (\`countTokens\` / \`tiktoken\`) exceeds your budget.`,
      });
    }
  },
);
