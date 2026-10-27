import type { RepoContext } from "../../context/types";
import { defineRule } from "../helpers";
import { publicAsset, rootLayouts } from "./site";

const ICON_FILE = /(^|\/)(?:src\/)?app\/(?:favicon\.ico|icon\d*\.\w+)$|(^|\/)(?:public|static)\/favicon(?:-\d+x\d+)?\.(?:ico|png|svg)$/;
const APPLE_FILE = /(^|\/)(?:src\/)?app\/apple-icon\d*\.\w+$|(^|\/)(?:public|static)\/apple-touch-icon(?:-\d+x\d+)?(?:-precomposed)?\.png$/;
const OG_W = 1200;
const OG_H = 630;

/** Problem with the OpenGraph image's size, if any: 1200×630 (or the same 1.91:1 ratio at ≥1200 px wide). */
function ogSizeProblem(ctx: RepoContext, text: string): string | null {
  const ogFile = ctx.images.find((i) => /(^|\/)app\/(?:.*\/)?opengraph-image\.(?:png|jpe?g|gif|webp)$/.test(i.path));
  const gen = ctx.files.all.find((f) => /(^|\/)app\/(?:.*\/)?opengraph-image\.[tj]sx?$/.test(f));
  let label: string;
  let w: number | undefined;
  let h: number | undefined;
  if (ogFile) [label, w, h] = [ogFile.path, ogFile.width, ogFile.height];
  else if (gen) {
    // Next defaults a generated image to 1200×630; only an explicit `size` can break it.
    const m = /\bsize\s*=\s*\{\s*width\s*:\s*(\d+)\s*,\s*height\s*:\s*(\d+)/.exec(ctx.getText(gen));
    if (!m) return null;
    [label, w, h] = [gen, Number(m[1]), Number(m[2])];
  } else {
    const url =
      /openGraph\s*:\s*\{[\s\S]*?images\s*:\s*[[{\s]*(?:url\s*:\s*)?["'`]([^"'`]+)/.exec(text)?.[1] ??
      /property\s*=\s*["']og:image["'][^>]*content\s*=\s*["']([^"']+)|content\s*=\s*["']([^"']+)["'][^>]*property\s*=\s*["']og:image/
        .exec(text)
        ?.slice(1)
        .find(Boolean);
    if (!url || /^(?:https?:)?\/\//.test(url) || url.includes("${")) return null;
    const asset = publicAsset(ctx, url);
    if (!asset) return `OpenGraph image ${url} not found under public/`;
    [label, w, h] = [asset.path, asset.width, asset.height];
  }
  if (!w || !h) return null;
  if ((w === OG_W && h === OG_H) || (w >= OG_W && Math.abs(w / h - OG_W / OG_H) < 0.02)) return null;
  return `OpenGraph image ${label} is ${w}×${h} (needs ${OG_W}×${OG_H})`;
}

export const seo01LaunchMeta = defineRule(
  { id: "SEO-01", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "Missing Launch Metadata (robots.txt, sitemap, OpenGraph)", scope: "repo" },
  (ctx, emit) => {
    const layouts = rootLayouts(ctx);
    if (!layouts.length) return;
    const all = ctx.files.all;
    const text = layouts.map((f) => ctx.getText(f)).join("\n");
    const metaObj = /export\s+(?:const\s+metadata|(?:async\s+)?function\s+generateMetadata)/.test(text);
    const has = (re: RegExp) => re.test(text);
    const missing: string[] = [];
    if (!has(/\btitle\s*:|<title\b/)) missing.push("title");
    if (!has(/\bdescription\s*:|name\s*=\s*["']description["']/)) missing.push("meta description");
    const ogFile = all.some((f) => /(^|\/)app\/(?:.*\/)?opengraph-image\.\w+$/.test(f));
    if (!ogFile && !has(/openGraph\s*:\s*\{[\s\S]*?images\s*:|property\s*=\s*["']og:image["']/)) missing.push("OpenGraph image");
    if (!all.some((f) => /(^|\/)(src\/)?app\/robots\.(ts|js|txt)$|(^|\/)(public|static)\/robots\.txt$|(^|\/)routes\/robots\.txt\/\+server\.[tj]s$/.test(f)))
      missing.push("robots.txt");
    if (
      !all.some((f) =>
        /(^|\/)(src\/)?app\/sitemap\.(ts|js|xml)$|(^|\/)(public|static)\/sitemap(-index)?\.xml$|(^|\/)routes\/sitemap\.xml\/\+server\.[tj]s$/.test(f),
      )
    )
      missing.push("sitemap");
    const paths = [...all, ...ctx.images.map((i) => i.path)];
    if (!paths.some((f) => ICON_FILE.test(f)) && !has(/rel\s*=\s*["'](?:shortcut )?icon["']|\bicons\s*:/)) missing.push("favicon");
    if (!paths.some((f) => APPLE_FILE.test(f)) && !has(/rel\s*=\s*["']apple-touch-icon|\bapple\s*:/)) missing.push("apple-touch-icon");
    const og = missing.includes("OpenGraph image") ? null : ogSizeProblem(ctx, text);
    if (og) missing.push(og);
    if (!missing.length) return;
    emit({
      file: layouts[0],
      line: 1,
      evidence: `missing: ${missing.join(", ")}${metaObj ? "" : " (no `export const metadata` in root layout)"}`,
      impact: `Launch traffic from search and social shares underperforms: no ${missing.join(", ")} means blank link previews on X/LinkedIn/Slack and slower or incomplete indexing.`,
      agentRemediationPrompt: /app\/layout/.test(layouts[0])
        ? `In ${layouts[0]}, export \`metadata: Metadata = { title: { default: "<Product>", template: "%s · <Product>" }, description: "…", openGraph: { images: ["/og.png"] }, twitter: { card: "summary_large_image" } }\` (remove any manual <head><title>), and add \`app/robots.ts\` and \`app/sitemap.ts\` using MetadataRoute.Robots / MetadataRoute.Sitemap with your production URL. Add \`app/icon.png\` + \`app/apple-icon.png\` (180×180) and a 1200×630 \`app/opengraph-image.png\`.`
        : `Add <title>, <meta name="description">, og:image/twitter:card tags to ${layouts[0]}, plus a robots.txt and sitemap.xml (static or generated), a favicon and apple-touch-icon, and a 1200×630 OpenGraph image.`,
    });
  },
);
