/** Public-surface readers shared by SEO-01/02/03, A11Y-01 and FIN-09/10: root layouts, marketing pages, public assets. */
import type { ImageAsset, RepoContext } from "../../context/types";

export const ROOT_LAYOUT =
  /^(src\/)?app\/layout\.[tj]sx?$|^src\/routes\/\+layout\.svelte$|^src\/app\.html$|^(public\/)?index\.html$|^pages\/_(app|document)\.[tj]sx?$|^app\/root\.tsx$|^(src\/)?layouts\/\w*(Layout|Base)\w*\.astro$|^(app\/)?app\.vue$/;

/** Route-group or top-level marketing pages and layouts (landing, pricing, blog, docs…). */
export const MARKETING_PAGE =
  /^(src\/)?app\/(?:\((?:marketing|site|public|landing|home)\)\/(?:.*\/)?|(?:pricing|about|blog|features|landing|docs|customers|changelog|contact)\/(?:.*\/)?)?(?:page|layout)\.[tj]sx?$|^src\/routes\/(?:\((?:marketing|site|public)\)\/)?(?:(?:pricing|about|blog|features|docs)\/)?\+(?:page|layout)\.svelte$|^(src\/)?pages\/(?:index|pricing|about|features)\.(?:[tj]sx?|astro|vue)$/;

/** An env read on the line or condition: the setting differs between preview and production builds. */
export const ENV_GUARD_RE =
  /process\.env|import\.meta\.env|\$env\/|VERCEL_ENV|NODE_ENV|NEXT_PUBLIC_\w*ENV|isProd|isPreview|isStaging|IS_PROD|DEPLOY_ENV|APP_ENV/;

export const rootLayouts = (ctx: RepoContext) => ctx.files.all.filter((f) => ROOT_LAYOUT.test(f));

export const isPublicDir = (f: string) => /^(?:[\w-]+\/)?(?:public|static)\//.test(f);

/** The local file a site-relative URL (`/og.png`) is served from: `public/`, `static/`, or an `app/` file convention. */
export function publicAsset(ctx: RepoContext, url: string): ImageAsset | undefined {
  if (!url.startsWith("/") || url.startsWith("//")) return undefined;
  const rel = url.split(/[?#]/)[0].slice(1);
  return ctx.images.find((i) => i.path === `public/${rel}` || i.path === `static/${rel}` || i.path.endsWith(`/public/${rel}`));
}
