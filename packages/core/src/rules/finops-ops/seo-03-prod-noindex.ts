import { defineRule, lineAt } from "../helpers";
import { ENV_GUARD_RE, MARKETING_PAGE, rootLayouts } from "./site";

const META_NOINDEX =
  /\brobots\s*:[^;]{0,200}?\bindex\s*:\s*false|robots\s*:\s*["'`][^"'`]*noindex|<meta\b[^>]*name\s*=\s*["']robots["'][^>]*content\s*=\s*["'][^"']*noindex|<meta\b[^>]*content\s*=\s*["'][^"']*noindex[^"']*["'][^>]*name\s*=\s*["']robots["']/g;
const ROBOTS_GEN = /(^|\/)(?:src\/)?app\/robots\.[tj]s$|(^|\/)routes\/robots\.txt\/\+server\.[tj]s$/;
const ROBOTS_TXT = /(^|\/)(?:public|static)\/robots\.txt$/;
const HEADER_FILES = /^(?:next\.config\.\w+|vercel\.json|netlify\.toml|(?:public|static)\/_headers)$/;

/** `User-agent: *` group that disallows everything. */
function blocksAll(robots: string): number {
  let star = false;
  const lines = robots.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].replace(/#.*/, "").trim();
    const ua = /^user-agent\s*:\s*(.+)$/i.exec(l);
    if (ua) star = ua[1].trim() === "*";
    else if (star && /^disallow\s*:\s*\/\s*$/i.test(l)) return i + 1;
  }
  return 0;
}

export const seo03ProdNoindex = defineRule({ id: "SEO-03", pillar: "FINOPS_OPS", severity: "HIGH", title: "Production Build Blocks Indexing" }, (ctx, emit) => {
  const impact =
    "Search engines drop every page that ships with this, so a launch gets zero organic traffic and existing rankings vanish within days, with no error anywhere.";
  const layouts = new Set([...rootLayouts(ctx), ...ctx.files.all.filter((f) => MARKETING_PAGE.test(f))]);
  for (const file of layouts) {
    const text = ctx.getCode(file).noComments;
    for (const m of text.matchAll(META_NOINDEX)) {
      const at = m.index ?? 0;
      const line = lineAt(text, at);
      // gated when the env check is in the match (`robots: isProd ? … : { index: false }`), on its line, or in a conditional just above
      const lines = text.split("\n");
      const above = lines.slice(Math.max(0, line - 3), line - 1).join("\n");
      if (ENV_GUARD_RE.test(m[0]) || ENV_GUARD_RE.test(lines[line - 1]) || (ENV_GUARD_RE.test(above) && /\?|&&|\bif\b/.test(above))) continue;
      emit({
        file,
        line,
        evidence: text.split("\n")[line - 1].trim(),
        impact,
        agentRemediationPrompt: `In ${file}:${line}, remove the noindex or gate it on the environment: \`robots: process.env.VERCEL_ENV === "production" ? { index: true, follow: true } : { index: false, follow: false }\` (or render the <meta name="robots" content="noindex"> only when the deploy isn't production).`,
      });
    }
  }
  for (const file of ctx.files.all) {
    let line = 0;
    let how = "";
    if (ROBOTS_TXT.test(file)) {
      line = blocksAll(ctx.getText(file));
      how = "static robots.txt ships to every environment";
    } else if (ROBOTS_GEN.test(file)) {
      const text = ctx.getCode(file).noComments;
      const m = /disallow\s*:\s*(?:\[\s*)?["'`]\/["'`]|Disallow:\s*\/\s*(?:\\n|["'`]|$)/im.exec(text);
      if (m && !ENV_GUARD_RE.test(text)) [line, how] = [lineAt(text, m.index), "generated robots has no environment check"];
    } else if (HEADER_FILES.test(file)) {
      const text = ctx.getCode(file).noComments;
      const m = /X-Robots-Tag["']?\s*[,:=]?\s*(?:["']?\s*,?\s*value\s*:\s*)?["']?[^"'\n]*noindex/i.exec(text);
      if (m && !(file.startsWith("next.config") && ENV_GUARD_RE.test(text)))
        [line, how] = [lineAt(text, m.index), "X-Robots-Tag: noindex header on every response"];
    }
    if (!line) continue;
    emit({
      file,
      line,
      evidence: `${ctx.getText(file).split("\n")[line - 1].trim()}  // ${how}`,
      impact,
      agentRemediationPrompt: ROBOTS_TXT.test(file)
        ? `Delete ${file} and add \`app/robots.ts\` returning \`process.env.VERCEL_ENV === "production" ? { rules: { userAgent: "*", allow: "/" }, sitemap: "https://<domain>/sitemap.xml" } : { rules: { userAgent: "*", disallow: "/" } }\` (or change line ${line} to \`Allow: /\`).`
        : `In ${file}:${line}, only block crawlers outside production: wrap it in \`if (process.env.VERCEL_ENV !== "production")\` (or your deploy-environment variable) and allow \`/\` in production.`,
    });
  }
});
