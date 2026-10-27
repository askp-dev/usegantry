/**
 * LLM call-site extractor (Sprint 21): one pass over server-side TS/JS for OpenAI / Anthropic / AI SDK /
 * LangChain generation calls. AI-01..07 and FIN-05..07 read these instead of re-matching `LLM_CALL_RE`.
 * Python, Go and Rust call sites aren't extracted yet (quirk 52).
 */

import aliasData from "../../data/model-aliases.json";
import type { CallSite, CodeIndex, FnInfo, ObjectEntry } from "../context/code-index";
import { GENAI_PACKAGES } from "../context/patterns";
import type { RepoContext, RouteNode } from "../context/types";

export type LlmApi = "chat" | "responses" | "messages" | "ai-sdk" | "langchain";

export interface LlmSite {
  file: string;
  ci: CodeIndex;
  call: CallSite;
  api: LlmApi;
  /** Entries of the options object (first arg; LangChain: the constructor config). Empty when it isn't a literal. */
  opts: ObjectEntry[];
  /** False when options come from a variable or a spread we can't see into. */
  optsKnown: boolean;
  model?: { literal?: string; env?: string; text: string };
  /** `messages` value text (noComments), resolved through a same-function `const`. */
  messages?: string;
  /** `prompt` / `input` value text. */
  prompt?: string;
  /** System / developer instructions: `system`, `instructions`, or `role: "system"` contents (resolved through consts). */
  system?: string;
  /** Names the result is bound to (`const r = await …`, `const { text } = await …`). */
  boundTo: string[];
  fn?: FnInfo;
  /** The route whose handler body contains this call. */
  route?: RouteNode;
}

const CALLEE =
  /\b(?:chat\s*\.\s*completions\s*\.\s*(?:create|parse|stream)|responses\s*\.\s*(?:create|stream)|messages\s*\.\s*(?:create|stream))|(?<![\w.$])(?:generateText|streamText|generateObject|streamObject)|\bnew\s+(?:Chat(?:OpenAI|Anthropic|GoogleGenerativeAI|VertexAI|MistralAI|Groq|Ollama|Bedrock(?:Converse)?|Cohere|Fireworks|TogetherAI)|AzureChatOpenAI)/;
const PRE =
  /chat\s*\.\s*completions|responses\s*\.|messages\s*\.\s*(?:create|stream)|generateText|streamText|generateObject|streamObject|new\s+(?:Chat\w+|AzureChatOpenAI)/;
const LOCAL_LLM_IMPORT = /(?:^|\/)(?:openai|anthropic|ai|llm|claude|gpt|model|models)(?:\.[jt]s)?$/;
const TEST_PATH = /(?:^|\/)(?:__tests__|tests?|spec|e2e|fixtures|mocks?|__mocks__|evals?)\/|\.(?:test|spec|eval)\.[cm]?[jt]sx?$/;

const cache = new WeakMap<RepoContext, LlmSite[]>();

/** Every server-side LLM generation call in the repo (cached per context). */
export function llmSites(ctx: RepoContext): LlmSite[] {
  const hit = cache.get(ctx);
  if (hit) return hit;
  const out: LlmSite[] = [];
  const front = new Set(ctx.files.frontendComponents);
  for (const file of ctx.files.all) {
    if (front.has(file) || TEST_PATH.test(file) || !/\.[cm]?[jt]sx?$/.test(file)) continue;
    const ci = ctx.getCode(file);
    if (!PRE.test(ci.masked)) continue;
    if (!ci.imports().some((i) => GENAI_PACKAGES.test(i.source) || LOCAL_LLM_IMPORT.test(i.source))) continue;
    const routes = ctx.routes.filter((r) => r.file === file && r.bodyStart != null);
    for (const call of ci.calls(CALLEE)) out.push(site(file, ci, call, routes));
  }
  cache.set(ctx, out);
  return out;
}

function site(file: string, ci: CodeIndex, call: CallSite, routes: RouteNode[]): LlmSite {
  const c = call.callee.replace(/\s+/g, "");
  const api: LlmApi = /^new/.test(c)
    ? "langchain"
    : /chat\.completions/.test(c)
      ? "chat"
      : /responses\./.test(c)
        ? "responses"
        : /messages\./.test(c)
          ? "messages"
          : "ai-sdk";
  const fn = ci.outerFunction(call.start) ?? ci.enclosingFunction(call.start);
  const first = ci.args(call)[0];
  let opts: ObjectEntry[] = [];
  let optsKnown = false;
  if (first) {
    let at = first[0];
    // `create(params)` → `const params = { … }` in the same function.
    if (ci.masked[at] !== "{") at = declStart(ci, ci.slice(first[0], first[1], "masked").trim(), fn) ?? -1;
    if (at >= 0 && ci.masked[at] === "{") {
      opts = ci.objectEntries(at);
      optsKnown = !opts.some((e) => e.spread);
    }
  }
  const val = (k: RegExp) => {
    const e = opts.find((x) => k.test(x.key));
    if (!e) return undefined;
    const raw = e.shorthand ? e.key : ci.slice(e.valueStart, e.valueEnd, "noComments");
    return resolve(ci, raw, fn);
  };
  const modelText = val(/^(?:model|modelName)$/);
  const messages = val(/^messages$/);
  const system =
    [val(/^(?:system|instructions|systemPrompt)$/), ...(messages ? systemContents(messages) : [])]
      .filter((x): x is string => !!x?.trim())
      .map((x) => (/^[A-Za-z_$][\w$]*$/.test(x.trim()) ? resolve(ci, x.trim(), fn) : x))
      .join("\n") || undefined;
  return {
    file,
    ci,
    call,
    api,
    opts,
    optsKnown,
    model: modelText ? parseModel(modelText) : undefined,
    messages,
    prompt: val(/^(?:prompt|input)$/),
    system,
    boundTo: boundNames(ci, call.start),
    fn,
    route: routes.find((r) => call.start >= r.bodyStart! && call.start < r.bodyEnd!),
  };
}

/** Offset of `X`'s initializer when `X` is a plain identifier declared in `fn` (or at file top level). */
export function declStart(ci: CodeIndex, name: string, fn?: FnInfo): number | undefined {
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) return undefined;
  const re = new RegExp(`\\b(?:const|let|var)\\s+${name.replace(/\$/g, "\\$")}\\s*(?::[^=\\n]+)?=\\s*`, "g");
  let best: number | undefined;
  for (const m of ci.findAll(re, "masked")) {
    const at = m.index + m[0].length;
    const inFn = fn && at > fn.bodyStart && at < fn.bodyEnd;
    if (inFn || !ci.enclosingFunction(at)) best = at;
  }
  return best;
}

/** Text of an identifier's initializer (array/object/template/call), else the identifier itself. */
export function resolve(ci: CodeIndex, raw: string, fn?: FnInfo): string {
  const at = declStart(ci, raw.trim(), fn);
  if (at == null) return raw;
  const ch = ci.masked[at];
  if (ch === "[" || ch === "{" || ch === "(") return ci.slice(at, ci.matchClose(at) + 1, "noComments");
  // Template literals can span lines; anything else ends at the first `;` or newline.
  if (ch === "`") return ci.text.slice(at, ci.text.indexOf("`", at + 1) + 1);
  const end = /[;\n]/.exec(ci.masked.slice(at))?.index ?? ci.text.length - at;
  return ci.slice(at, at + end, "noComments");
}

/** `content` of `role: "system" | "developer"` entries in a messages literal. */
function systemContents(messages: string): string[] {
  const out: string[] = [];
  for (const m of messages.matchAll(/role\s*:\s*["'`](?:system|developer)["'`]\s*,\s*content\s*:\s*/g)) {
    const rest = messages.slice(m.index! + m[0].length);
    const q = rest[0];
    if (q === '"' || q === "'" || q === "`") out.push(rest.slice(0, rest.indexOf(q, 1) + 1));
    else out.push(/^[^,}\n]+/.exec(rest)?.[0] ?? "");
  }
  return out;
}

function parseModel(text: string): LlmSite["model"] {
  const env = /process\.env\.([A-Z0-9_]+)|import\.meta\.env\.([A-Z0-9_]+)|Deno\.env\.get\(\s*["']([A-Z0-9_]+)/.exec(text);
  const lit = /["'`]([\w.:/@-]+)["'`]/.exec(text);
  return { literal: env ? undefined : lit?.[1], env: env ? (env[1] ?? env[2] ?? env[3]) : undefined, text };
}

function boundNames(ci: CodeIndex, start: number): string[] {
  const before = ci.masked.slice(Math.max(0, start - 160), start);
  const m = /(?:const|let|var)\s+(\{[^}]*\}|[\w$]+)\s*(?::[^=]+)?=\s*(?:await\s+)?(?:[\w$]+\s*\.\s*)*$/.exec(before);
  if (!m) return [];
  return (m[1].replace(/[\w$]+\s*:/g, "").match(/[A-Za-z_$][\w$]*/g) ?? []).filter((n) => n !== "await");
}

/** Max-output-token option names across providers. */
export const MAX_TOKENS_KEY =
  /^(?:max_tokens|maxTokens|maxOutputTokens|max_output_tokens|max_completion_tokens|maxCompletionTokens|maxTokensToSample|max_tokens_to_sample)$/;

/** Moderation / guardrail vocabulary (AI-02). */
export const MODERATION_RE =
  /\bmoderations\s*\.\s*create\b|omni-moderation|text-moderation|llama-?guard|LlamaGuard|ApplyGuardrail|applyGuardrail|guardrailIdentifier|guardrailConfig|ContentSafetyClient|ai-content-safety|contentsafety|analyzeText|\bmoderat\w*\s*\(|\bguardrails?\w*\s*\(|\bclassify(?:Input|Output|Content|Toxicity)\w*\s*\(|perspective(?:api)?|commentanalyzer|lakera|rebuff|nemoguardrails/i;

/** Files and dependencies that mean an eval suite exists (AI-08). */
export const EVAL_FILE_RE =
  /(?:^|\/)promptfooconfig\.(?:ya?ml|json|[cm]?[jt]s)$|(?:^|\/)evals?\/.+\.(?:ya?ml|jsonl?|[cm]?[jt]s|py|csv)$|\.eval\.[cm]?[jt]s$|(?:^|\/)braintrust\.json$|(?:^|\/)inspect_?\w*\.py$/;
export const EVAL_DEP_RE = /^(?:promptfoo|braintrust|autoevals|langsmith|deepeval|inspect-ai|inspect_ai|@braintrust\/\w+|evalite)$/;
export const EVAL_RUN_RE =
  /\bpromptfoo(?:@[\w.-]+)?\s+eval\b|\bbraintrust\s+eval\b|\bdeepeval\s+test\b|\binspect\s+eval\b|\bevalite\b|\bnpm\s+run\s+evals?\b|\b(?:bun|pnpm|yarn)\s+(?:run\s+)?evals?\b|promptfoo\/promptfoo-action|braintrustdata\/eval-action/;

type AliasTable = { version: string; providers: Record<string, { aliases: string[] }>; aliasPatterns: string[]; pinnedPatterns: string[] };
const ALIASES = aliasData as AliasTable;
const ALIAS_SET = new Set(Object.values(ALIASES.providers).flatMap((p) => p.aliases));
const ALIAS_RES = ALIASES.aliasPatterns.map((p) => new RegExp(p));
const PINNED_RES = ALIASES.pinnedPatterns.map((p) => new RegExp(p));
export const MODEL_ALIASES_VERSION = ALIASES.version;

/** True when `id` is a moving alias (undated or `-latest`). Unknown, dated or fine-tuned ids aren't. */
export function isModelAlias(id: string): boolean {
  const bare = id.replace(/^(?:openai|anthropic|google|mistral|groq)[/:]/, "");
  if (PINNED_RES.some((r) => r.test(bare))) return false;
  return ALIAS_SET.has(bare) || ALIAS_RES.some((r) => r.test(bare));
}
