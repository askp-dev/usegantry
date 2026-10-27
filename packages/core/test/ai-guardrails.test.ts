import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildRepoContext } from "../src/context/builder";
import type { RuleDefinition } from "../src/context/types";
import { ai01OutputSink } from "../src/rules/ai/ai-01-output-sink";
import { ai02NoModeration } from "../src/rules/ai/ai-02-no-moderation";
import { ai03SystemPromptSecrets } from "../src/rules/ai/ai-03-system-prompt-secrets";
import { ai04UntrustedInstructions } from "../src/rules/ai/ai-04-untrusted-instructions";
import { ai05NoModelFallback } from "../src/rules/ai/ai-05-no-model-fallback";
import { ai06UnboundedHistory } from "../src/rules/ai/ai-06-unbounded-history";
import { ai07UnpinnedModel } from "../src/rules/ai/ai-07-unpinned-model";
import { ai08NoEvals } from "../src/rules/ai/ai-08-no-evals";
import { fin05NoOutputTokenCap } from "../src/rules/finops-ops/fin-05-no-output-token-cap";
import { fin06NoTokenAttribution } from "../src/rules/finops-ops/fin-06-no-token-attribution";
import { fin07NoUserQuota } from "../src/rules/finops-ops/fin-07-no-user-quota";
import { isModelAlias, llmSites } from "../src/rules/llm-sites";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const pkg = JSON.stringify({ dependencies: { next: "15.1.0", openai: "4.70.0", ai: "4.0.0", "@ai-sdk/openai": "1.0.0" } });
function repo(files: Record<string, string>): string {
  const d = mkdtempSync(join(tmpdir(), "gantry-ai-"));
  dirs.push(d);
  for (const [rel, text] of Object.entries({ "package.json": pkg, ...files })) {
    mkdirSync(dirname(join(d, rel)), { recursive: true });
    writeFileSync(join(d, rel), text);
  }
  return d;
}
const ctxOf = async (files: Record<string, string>) => buildRepoContext(repo(files), { config: { offline: true } });
const run = async (rule: RuleDefinition, files: Record<string, string>) => rule.run(await ctxOf(files));
const route = (body: string, imports = "") =>
  `import OpenAI from "openai";\nimport { generateText, streamText } from "ai";\nimport { openai as p } from "@ai-sdk/openai";\n${imports}\nconst openai = new OpenAI();\nexport async function POST(req: Request) {\n${body}\n}\n`;
const R = "app/api/gen/route.ts";

describe("llm-sites", () => {
  test("extracts api, model, options, system prompt (through consts) and bound names", async () => {
    const ctx = await ctxOf({
      [R]: route(
        `const SYSTEM = \`Be terse.\`;\nconst { text } = await generateText({ model: p("gpt-4o-2024-11-20"), system: SYSTEM, prompt: "x", maxOutputTokens: 100 });\nconst r = await openai.chat.completions.create({ model: process.env.MODEL ?? "gpt-4o-2024-11-20", messages: [{ role: "system", content: "S" }, { role: "user", content: "u" }] });\nreturn Response.json({ text });`,
      ),
    });
    const [a, b] = llmSites(ctx);
    expect([a.api, a.model?.literal, a.system, a.boundTo, a.route?.urlPath]).toEqual(["ai-sdk", "gpt-4o-2024-11-20", "`Be terse.`", ["text"], "/api/gen"]);
    expect([b.api, b.model?.env, b.system, b.boundTo]).toEqual(["chat", "MODEL", '"S"', ["r"]]);
  });
  test("alias table: undated and -latest are aliases; dated snapshots and fine-tunes aren't", () => {
    expect(["gpt-4o", "chatgpt-4o-latest", "claude-3-5-sonnet-latest", "openai/gpt-4o-mini"].map(isModelAlias)).toEqual([true, true, true, true]);
    expect(["gpt-4o-2024-11-20", "claude-sonnet-4-5-20250929", "ft:gpt-4o-mini:acme::abc", "my-model"].map(isModelAlias)).toEqual([false, false, false, false]);
  });
});

describe("AI-01 output sinks", () => {
  test("fires on eval, redirect and raw SQL interpolation of completion text", async () => {
    const out = await run(ai01OutputSink, {
      [R]: route(
        `const r = await openai.chat.completions.create({ model: "m", messages: [] });\nconst code = r.choices[0].message.content;\neval(code);\nawait db.query(\`select * from t where name = '\${code}'\`);\nreturn Response.redirect(code);`,
        'import { db } from "@/lib/db";',
      ),
    });
    expect(out.map((f) => f.evidence.split("// ")[1]).sort()).toEqual([
      "model output `code` executed as code",
      "model output `code` used as a redirect target (open redirect)",
      "model output `code` used in a raw SQL query",
    ]);
  });
  test("silent on DOMPurify, parameterized SQL and fixed-origin fetch", async () => {
    const out = await run(ai01OutputSink, {
      [R]: route(
        `const { text } = await generateText({ model: p("m"), prompt: "x" });\nconst html = DOMPurify.sanitize(text);\nawait db.query("select * from t where name = $1", [text]);\nawait fetch(\`https://api.example.com/search?q=\${encodeURIComponent(text)}\`);\nreturn new Response(html);`,
        'import DOMPurify from "isomorphic-dompurify";\nimport { db } from "@/lib/db";',
      ),
      "app/chat.tsx": `"use client";\nimport { useChat } from "ai/react";\nexport function C() { const { messages } = useChat(); return messages.map((m) => <p key={m.id}>{m.content}</p>); }\n`,
    });
    expect(out).toEqual([]);
  });
});

describe("AI-02 moderation", () => {
  test("HIGH when output is written to a shared table; silent with a moderation call", async () => {
    const body = `const { prompt } = await req.json();\nconst { text } = await generateText({ model: p("m"), prompt, maxOutputTokens: 9 });\nawait prisma.post.create({ data: { body: text, isPublic: true } });\nreturn Response.json({ text });`;
    const out = await run(ai02NoModeration, { [R]: route(body, 'import { prisma } from "@/lib/db";') });
    expect(out.map((f) => f.severity)).toEqual(["HIGH"]);
    const ok = await run(ai02NoModeration, {
      [R]: route(`if ((await openai.moderations.create({ input: "x" })).results[0].flagged) return;\n${body}`, 'import { prisma } from "@/lib/db";'),
    });
    expect(ok).toEqual([]);
  });
});

describe("AI-03 system prompt secrets", () => {
  test("fires on unscoped DB rows; silent on a public env var and the caller's own rows", async () => {
    const fire = await run(ai03SystemPromptSecrets, {
      [R]: route(
        `const all = await prisma.order.findMany({});\nawait generateText({ model: p("m"), system: \`Orders: \${JSON.stringify(all)}\`, prompt: "x" });`,
        'import { prisma } from "@/lib/db";',
      ),
    });
    expect(fire[0].evidence).toContain("`all` = an unscoped DB read");
    const ok = await run(ai03SystemPromptSecrets, {
      [R]: route(
        `const mine = await prisma.order.findMany({ where: { userId: user.id } });\nawait generateText({ model: p("m"), system: \`Site \${process.env.NEXT_PUBLIC_SITE_NAME}. Orders: \${JSON.stringify(mine)}\`, prompt: "x" });`,
        'import { prisma } from "@/lib/db";',
      ),
    });
    expect(ok).toEqual([]);
  });
});

describe("AI-04 untrusted instructions", () => {
  test("fires when a fetched page is interpolated into the system role", async () => {
    const out = await run(ai04UntrustedInstructions, {
      [R]: route(
        `const { url } = await req.json();\nconst page = await (await fetch(url)).text();\nawait generateText({ model: p("m"), system: \`Summarise: \${page}\`, prompt: "go" });`,
      ),
    });
    expect(out[0].evidence).toContain("system prompt interpolates `page`");
  });
  test("HIGH for a DB-write tool; silent once the write tool needs approval", async () => {
    const tools = (extra: string) =>
      `tools: { browse: tool({ execute: async ({ u }) => (await fetch(u)).text() }), saveNote: tool({ ${extra}execute: async ({ t }) => prisma.note.create({ data: { t } }) }) }`;
    const body = (extra: string) => `await generateText({ model: p("m"), prompt: "x", ${tools(extra)} });`;
    const imp = 'import { tool } from "ai";\nimport { prisma } from "@/lib/db";';
    expect((await run(ai04UntrustedInstructions, { [R]: route(body(""), imp) })).map((f) => f.severity)).toEqual(["HIGH"]);
    expect(await run(ai04UntrustedInstructions, { [R]: route(body("needsApproval: true, "), imp) })).toEqual([]);
  });
});

describe("AI-05 / AI-06 / AI-07", () => {
  test("AI-05 is silent inside try/catch and with a fallback chain", async () => {
    expect(
      await run(ai05NoModelFallback, {
        [R]: route(`try { await generateText({ model: p("m"), prompt: "x" }); } catch { return new Response("busy", { status: 503 }); }`),
      }),
    ).toEqual([]);
    expect(await run(ai05NoModelFallback, { [R]: route(`await generateText({ model: createFallback([p("a"), p("b")]), prompt: "x" });`) })).toEqual([]);
  });
  test("AI-06 fires on DB history; silent after slice or a schema max", async () => {
    const imp = 'import { prisma } from "@/lib/db";';
    const fire = await run(ai06UnboundedHistory, {
      [R]: route(
        `const history = await prisma.message.findMany({ where: { chatId: "c" } });\nawait generateText({ model: p("m"), messages: [...history, { role: "user", content: "x" }] });`,
        imp,
      ),
    });
    expect(fire[0].evidence).toContain("from the database");
    expect(
      await run(ai06UnboundedHistory, {
        [R]: route(`const { messages } = await req.json();\nawait generateText({ model: p("m"), messages: messages.slice(-20) });`),
      }),
    ).toEqual([]);
    expect(
      await run(ai06UnboundedHistory, {
        [R]: route(
          `const { messages } = Body.parse(await req.json()); // z.array(M).max(50)\nconst B = z.array(M).max(50);\nawait generateText({ model: p("m"), messages });`,
        ),
      }),
    ).toEqual([]);
  });
  test("AI-07 fires on an unguarded env model and an unversioned stored prompt", async () => {
    const out = await run(ai07UnpinnedModel, {
      [R]: route(
        `const r = await openai.chat.completions.create({ model: process.env.CHAT_MODEL, messages: [{ role: "system", content: "Be nice" }] });\nawait prisma.answer.create({ data: { text: r.choices[0].message.content } });`,
        'import { prisma } from "@/lib/db";',
      ),
    });
    expect(out[0].evidence).toContain("model read from `CHAT_MODEL` with no default or allowlist; inline system prompt; stored output has no prompt version");
  });
});

describe("AI-08 evals", () => {
  test("evals present but no workflow runs them; silent when CI runs promptfoo", async () => {
    const files = { "lib/ai.ts": 'import OpenAI from "openai";\nexport const c = new OpenAI();\n', "evals/cases.yaml": "- vars: {}\n" };
    const wf = (run: string) => `on: pull_request\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: ${run}\n`;
    const fire = await run(ai08NoEvals, { ...files, ".github/workflows/ci.yml": wf("npm test") });
    expect(fire[0].evidence).toContain("no CI workflow or hook runs it");
    expect(await run(ai08NoEvals, { ...files, ".github/workflows/ci.yml": wf("npx promptfoo@latest eval") })).toEqual([]);
  });
});

describe("FIN-05 / FIN-06 / FIN-07", () => {
  test("FIN-05 skips options it can't see; fires on a visible params object without a cap", async () => {
    expect(await run(fin05NoOutputTokenCap, { [R]: route(`await openai.chat.completions.create({ ...base, messages: [] });`) })).toEqual([]);
    const out = await run(fin05NoOutputTokenCap, { [R]: route(`const params = { model: "m", messages: [] };\nawait openai.chat.completions.create(params);`) });
    expect(out).toHaveLength(1);
  });
  const authed = (body: string) =>
    route(`const user = await requireUser();\n${body}`, 'import { requireUser } from "@/lib/auth";\nimport { ratelimit } from "@/lib/ratelimit";');
  test("FIN-06 is silent when the user id is passed to the provider", async () => {
    expect(
      await run(fin06NoTokenAttribution, { [R]: authed(`await openai.chat.completions.create({ model: "m", max_tokens: 9, user: user.id, messages: [] });`) }),
    ).toEqual([]);
  });
  test("FIN-07: a rate limit doesn't count as a quota; a credits check does; image generation counts as paid", async () => {
    const limited = authed(`await ratelimit.limit(user.id);\nawait openai.images.generate({ prompt: "x" });`);
    expect((await run(fin07NoUserQuota, { [R]: limited })).map((f) => f.evidence.split("//")[1].trim())).toEqual([
      "POST /api/gen: authed, no credit/quota/plan-limit read before the paid call",
    ]);
    expect(
      await run(fin07NoUserQuota, {
        [R]: authed(`if ((await getCredits(user.id)) < 1) return new Response("", { status: 402 });\nawait openai.images.generate({ prompt: "x" });`),
      }),
    ).toEqual([]);
  });
});
