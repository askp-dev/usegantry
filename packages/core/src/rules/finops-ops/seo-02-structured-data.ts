import { defineRule, lineAt } from "../helpers";
import { rootLayouts } from "./site";

const LD_TAG = /<script\b[^>]*type\s*=\s*["'{]?\s*["']?application\/ld\+json["']?\s*}?[^>]*>([\s\S]*?)<\/script>/g;

/** The literal JSON inside a JSON-LD script, or null when it's built at runtime (`JSON.stringify(obj)`, `{jsonLd}`). */
function literalJson(body: string): string | null {
  const t = body.trim();
  const html = /__html\s*:\s*(["'`])([\s\S]*)\1\s*}}/.exec(t);
  if (html) return html[2].includes("${") ? null : html[2];
  return /^[{[]/.test(t) && !/^\{\s*[A-Za-z_$][\w$.]*\s*}$|^\{\s*JSON\./.test(t) ? t : null;
}

export const seo02StructuredData = defineRule(
  { id: "SEO-02", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "No Structured Data for Search and Answer Engines", scope: "repo" },
  (ctx, emit) => {
    const layouts = rootLayouts(ctx);
    if (!layouts.length) return;
    let found = false;
    for (const file of ctx.files.all) {
      if (!ctx.files.frontendComponents.includes(file) && !/\.(?:html?|astro|mdx)$/.test(file)) continue;
      const text = ctx.getText(file);
      if (!text.includes("ld+json")) continue;
      found = true;
      for (const m of text.matchAll(LD_TAG)) {
        const json = literalJson(m[1]);
        if (json === null) continue;
        let problem: string | null = null;
        try {
          const data = JSON.parse(json);
          const nodes = Array.isArray(data) ? data : Array.isArray(data?.["@graph"]) ? data["@graph"] : [data];
          if (!nodes.some((n: unknown) => n && typeof n === "object" && "@type" in n)) problem = "JSON-LD has no @type";
        } catch (e) {
          problem = `JSON-LD fails to parse (${e instanceof Error ? e.message : String(e)})`;
        }
        if (!problem) continue;
        const line = lineAt(text, m.index ?? 0);
        emit({
          file,
          line,
          evidence: `${text.split("\n")[line - 1].trim()}  // ${problem}`,
          impact: `${problem}, so Google, Bing and AI answer engines ignore it: no rich results, and assistants can't tell what the product is or costs.`,
          agentRemediationPrompt: `In ${file}:${line}, make the JSON-LD valid JSON with \`"@context": "https://schema.org"\` and an \`"@type"\` (Organization, SoftwareApplication, Product or FAQPage). Build it as an object and render it with \`dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}\` so it can't drift out of syntax.`,
        });
      }
    }
    if (found) return;
    const file = layouts[0];
    emit({
      file,
      line: 1,
      evidence: `no application/ld+json script in ${layouts.join(", ")} or any page/component`,
      impact:
        "Search and AI answer engines (Google rich results, ChatGPT/Perplexity citations) can't read what the product is, who makes it or what it costs, so listings and answers fall back to guessing from page text.",
      agentRemediationPrompt: /app\/layout/.test(file)
        ? `In ${file}, add \`const jsonLd = { "@context": "https://schema.org", "@type": "SoftwareApplication", name: "<Product>", applicationCategory: "BusinessApplication", offers: { "@type": "Offer", price: "0", priceCurrency: "USD" }, publisher: { "@type": "Organization", name: "<Company>", url: "https://<domain>" } }\` and render \`<script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />\` inside <body>. Add FAQPage JSON-LD to the pricing/FAQ page.`
        : `In ${file}, add a \`<script type="application/ld+json">\` with an Organization + SoftwareApplication (or Product) object using schema.org types.`,
    });
  },
);
