import { defineRule, lineAt, openingTags } from "../helpers";
import { isPublicDir } from "./site";

const MAX_PUBLIC = 500_000;
const MAX_HERO = 200_000;
const HERO = /hero|banner|cover|header|background|bg[-_.]|splash|landing/i;
/** Files where a raw <img> is required or harmless: generated OG images, email templates. */
const RAW_OK = /opengraph-image|twitter-image|(^|\/)emails?\/|\.email\.[tj]sx$/;

const kb = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.round(n / 1000)} KB`);

export const fin09UnoptimizedImages = defineRule({ id: "FIN-09", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "Unoptimized Images" }, (ctx, emit) => {
  const dep = (n: string) => ctx.dependencies.has(n);
  const optimizer =
    ctx.framework === "nextjs" || dep("next")
      ? { name: "next/image", fix: '`import Image from "next/image"` and `<Image src=… alt=… width={…} height={…} />` (or `fill` + `sizes`)' }
      : dep("@nuxt/image") || dep("@nuxt/image-edge")
        ? { name: "@nuxt/image", fix: '`<NuxtImg src=… width=… height=… format="webp" />`' }
        : dep("astro")
          ? { name: "astro:assets", fix: '`import { Image } from "astro:assets"` and `<Image src={imported} alt=… />`' }
          : null;
  if (optimizer)
    for (const file of ctx.files.frontendComponents) {
      if (RAW_OK.test(file) || !/\.(?:[tj]sx|vue|astro|svelte)$/.test(file)) continue;
      const text = ctx.getCode(file).noComments;
      if (!text.includes("<img")) continue;
      const raw = openingTags(text, /^img$/).filter((t) => !/src\s*=\s*\{?\s*["'`](?:data:|[^"'`]*\.svg\b)/.test(t.attrs));
      if (!raw.length) continue;
      const line = lineAt(text, raw[0].start);
      emit({
        file,
        line,
        evidence: `${text.split("\n")[line - 1].trim()}${raw.length > 1 ? `  // +${raw.length - 1} more raw <img>` : ""}`,
        impact: `Raw <img> skips ${optimizer.name}: full-size originals ship to every phone with no WebP/AVIF, resizing or lazy loading, which inflates bandwidth bills and LCP (Core Web Vitals rank the page lower).`,
        agentRemediationPrompt: `In ${file}:${line}, replace each raw \`<img>\` with ${optimizer.fix}. Keep the alt text; add \`priority\` only to the above-the-fold hero.`,
      });
    }
  for (const img of ctx.images) {
    if (!isPublicDir(img.path) || img.format === "svg" || img.format === "ico") continue;
    const why: string[] = [];
    if (img.bytes > MAX_PUBLIC) why.push(`over ${kb(MAX_PUBLIC)}`);
    if (HERO.test(img.path.split("/").pop() ?? "") && img.bytes > MAX_HERO && img.format !== "webp" && img.format !== "avif")
      why.push(`${img.format.toUpperCase()} hero over ${kb(MAX_HERO)} (not WebP/AVIF)`);
    if (!why.length) continue;
    const dims = img.width && img.height ? ` ${img.width}×${img.height}` : "";
    const out = img.path.replace(/\.\w+$/, ".webp");
    emit({
      file: img.path,
      line: 1,
      evidence: `${img.path}: ${kb(img.bytes)} ${img.format.toUpperCase()}${dims} (${why.join("; ")})`,
      impact: `Every visit downloads ${kb(img.bytes)} for one image: public/ files bypass the image optimizer, so this is paid CDN egress on each view and a slow first paint on mobile.`,
      agentRemediationPrompt: `Re-encode ${img.path} to WebP/AVIF at the largest size it's displayed (e.g. \`npx sharp-cli -i ${img.path} -o ${out} -f webp -q 75 resize 1920\`), keep it under ${kb(MAX_HERO)}, update references to ${out}, and render it through ${optimizer?.name ?? "a responsive <picture>/srcset"}.`,
    });
  }
});
