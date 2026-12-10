import { defineRule, routeBody } from "../helpers";
import { resolve } from "../llm-sites";
import { MARKETING_PAGE } from "./site";

/** Metered third-party APIs: every uncached call is billed. */
const PAID_API_RE =
  /openai|anthropic|cohere|mistral|groq|replicate|together|perplexity|elevenlabs|deepgram|assemblyai|fal\.(?:ai|run)|stability\.ai|huggingface|generativelanguage|maps\.googleapis|googleapis\.com\/(?:maps|customsearch)|serpapi|exa\.ai|tavily|firecrawl|scrapingbee|clearbit|openweathermap|alphavantage|polygon\.io/i;
const NO_STORE_RE = /cache\s*:\s*["'`]no-store["'`]|revalidate\s*:\s*0\b/;
const FILE_NO_STORE_RE = /export\s+const\s+(?:revalidate\s*=\s*0\b|fetchCache\s*=\s*["'`](?:force|default)-no-store)/;
const CACHE_HEADER_RE = /cache-control|s-maxage|max-age|stale-while-revalidate|unstable_cache|\bcacheLife\(|["'`]use cache["'`]/i;
const FILE_CACHE_RE = /export\s+const\s+(?:revalidate\s*=\s*[1-9]|dynamic\s*=\s*["'`]force-static)|^\s*["'`]use cache["'`]/m;
const SKIP_GET = /health|webhook|cron|auth|oauth|callback|stream|sse|events|realtime|ws\b|og\b|logout|session|me\b/i;
const EMBED_RE = /\b(?:embeddings\.create|embedMany|embedQuery|embedDocuments|embedContent)\s*\(|\bembed\s*\(/;
const EMBED_WRITE_PATH = /ingest|index|upload|import|sync|backfill|seed|webhook|cron/i;
const MEMO_RE = /cache|redis|\bkv\b|lru|memo|unstable_cache|upstash/i;

export const fin10MissingCaching = defineRule(
  { id: "FIN-10", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "Missing Caching on Repeat-Cost Paths" },
  (ctx, emit) => {
    const serverFiles = new Set([
      ...ctx.files.serverRoutesAndActions,
      ...ctx.files.frontendComponents.filter((f) => /(^|\/)app\/(?:.*\/)?(?:page|layout)\.[tj]sx?$/.test(f)),
    ]);
    // 1. paid API fetches opted out of the Data Cache (server components, route handlers)
    for (const file of serverFiles) {
      const ci = ctx.getCode(file);
      if (!ci.masked.includes("fetch") || /^\s*["']use client["']/.test(ci.text)) continue;
      const fileNoStore = FILE_NO_STORE_RE.test(ci.masked);
      for (const call of ci.calls(/(?<![\w.$])fetch/)) {
        const args = ci.args(call);
        if (!args.length) continue;
        const fn = ci.enclosingFunction(call.start);
        const url = resolve(ci, ci.slice(args[0][0], args[0][1], "noComments"), fn);
        if (!PAID_API_RE.test(url)) continue;
        const opts = args[1] ? resolve(ci, ci.slice(args[1][0], args[1][1], "noComments"), fn) : "";
        if (!fileNoStore && !NO_STORE_RE.test(opts)) continue;
        const host = PAID_API_RE.exec(url)?.[0];
        emit({
          file,
          line: call.line,
          evidence: ci.snippet(call.start),
          impact: `This ${host} request is billed on every page view or request: \`no-store\`/\`revalidate 0\` turns off the fetch cache, so identical inputs are paid for again and a traffic spike becomes a bill spike.`,
          agentRemediationPrompt: `In ${file}:${call.line}, cache the ${host} response: replace \`cache: "no-store"\` with \`next: { revalidate: 3600, tags: ["<key>"] }\` (or wrap the call in \`unstable_cache\`/\`"use cache"\` keyed on its inputs). Keep no-store only for per-user data and move that call behind auth.`,
        });
      }
    }
    // 2. marketing pages forced dynamic
    for (const file of ctx.files.all.filter((f) => MARKETING_PAGE.test(f))) {
      const ci = ctx.getCode(file);
      const m = /export\s+const\s+dynamic\s*=\s*["'`]force-dynamic["'`]/.exec(ci.noComments);
      if (!m) continue;
      const line = ci.lineOf(m.index);
      emit({
        file,
        line,
        evidence: ci.lineText(line).trim(),
        impact:
          "A public marketing page is rendered on the server for every visitor instead of served from the CDN, so launch traffic is billed as compute and pages slow down under load.",
        agentRemediationPrompt: `In ${file}:${line}, delete \`export const dynamic = "force-dynamic"\` and use \`export const revalidate = 3600\` (ISR). Move anything per-user into a client component or a separate dynamic route.`,
      });
    }
    // 3. public GET API routes without Cache-Control
    const globalHeaders = ["next.config.js", "next.config.mjs", "next.config.ts", "vercel.json", "netlify.toml", "public/_headers"].some(
      (f) => ctx.hasFile(f) && /cache-control/i.test(ctx.getText(f)) && /\/api/.test(ctx.getText(f)),
    );
    if (!globalHeaders)
      for (const r of ctx.routes) {
        if (r.method !== "GET" || r.hasAuthGuard || !/\/api\//.test(r.urlPath) || SKIP_GET.test(r.urlPath)) continue;
        const { ci, a, b } = routeBody(ctx, r);
        // headers set in the handler, or route-segment caching for the whole file
        if (CACHE_HEADER_RE.test(ci.slice(a, b, "noComments")) || FILE_CACHE_RE.test(ci.noComments)) continue;
        if (/\bcookies\(\)|\bheaders\(\)|getSession|getServerSession|auth\(\)/.test(ci.slice(a, b))) continue;
        const line = ci.lineOf(a);
        emit({
          file: r.file,
          line,
          evidence: `GET ${r.urlPath}: public, no Cache-Control`,
          impact: `GET ${r.urlPath} is public but sends no Cache-Control, so every request (crawlers, polling clients, refreshes) hits the function and the database instead of the CDN.`,
          agentRemediationPrompt: `In ${r.file}, return the response with \`headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" }\` (tune to how fresh the data must be), or \`export const revalidate = 60\`. If it is actually per-user, add auth and \`Cache-Control: private, no-store\`.`,
        });
      }
    // 4. static assets from a Node server without cache headers
    for (const file of ctx.files.all) {
      if (!/\.(?:[cm]?[tj]s)$/.test(file) || ctx.files.frontendComponents.includes(file)) continue;
      const ci = ctx.getCode(file);
      if (!/\bstatic\s*\(|serveStatic\s*\(/.test(ci.masked)) continue;
      for (const call of ci.calls(/\bexpress\.static|(?<![\w.$])serveStatic/)) {
        if (/maxAge|immutable|setHeaders|cacheControl/i.test(ci.slice(call.openParen, call.closeParen))) continue;
        emit({
          file,
          line: call.line,
          evidence: ci.snippet(call.start),
          impact:
            "Static assets are served with no max-age, so browsers revalidate (or refetch) every file on every page load: wasted egress and slower repeat visits.",
          agentRemediationPrompt: `In ${file}:${call.line}, pass cache options: \`express.static(dir, { maxAge: "1y", immutable: true })\` for hashed build assets (and a short maxAge for unhashed files), or put a CDN in front.`,
        });
      }
    }
    // 5. per-request embeddings with no cache in the file
    for (const file of ctx.files.serverRoutesAndActions) {
      const ci = ctx.getCode(file);
      if (EMBED_WRITE_PATH.test(file) || !EMBED_RE.test(ci.masked) || MEMO_RE.test(ci.masked)) continue;
      if (ctx.dataQueries.some((q) => q.file === file && q.kind === "cache")) continue;
      const call = ci.calls(/\b(?:embeddings\.create|embedMany|embedQuery|embedDocuments|embedContent)|(?<![\w.$])embed(?=\s*\()/)[0];
      if (!call) continue;
      emit({
        file,
        line: call.line,
        evidence: ci.snippet(call.start),
        impact: "The same query text is embedded (and billed) again on every request; popular searches and retries pay for identical vectors.",
        agentRemediationPrompt: `In ${file}:${call.line}, cache embeddings by a hash of model + input: \`const key = "emb:" + sha256(model + text); const hit = await redis.get(key); if (!hit) { …embed…; await redis.set(key, vec, { ex: 86400 }) }\`.`,
      });
    }
  },
);
