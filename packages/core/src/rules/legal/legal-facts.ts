/**
 * What the code says about retention, trackers, data-subject requests, EU/CA reach and shipped artifacts.
 * Shared by LEG-07/08/10/11 and the legal compiler's RETENTION / COOKIES / DSR blocks and notices file.
 */
import type { RepoContext } from "../../context/types";
import { lineAt, snake } from "../helpers";

// ── policy text ─────────────────────────────────────────────────────────────
const PRIVACY_PAGE =
  /(^|\/)(?:src\/)?(?:app|pages|routes)\/(?:.*\/)?privacy(?:-policy)?(?:\/(?:page|\+page|index)\.\w+|\.(?:tsx|jsx|mdx|md|svelte|vue|astro|html))$/;

/** The privacy policy: a legal doc named privacy, else the /privacy page. */
export function privacyPolicy(ctx: RepoContext): { file: string; text: string } | null {
  const file = ctx.files.legalDocs.find((f) => /privacy/i.test(f)) ?? ctx.files.all.find((f) => PRIVACY_PAGE.test(f));
  return file ? { file, text: ctx.getText(file) } : null;
}

/** Text under the first heading (markdown `#` or `<hN>`) matching `re`, up to the next heading of the same or higher level. */
function section(text: string, re: RegExp): string | null {
  const heads = [...text.matchAll(/^(#{1,6})\s+(.+)$|<h([1-6])[^>]*>([^<]+)</gm)].map((m) => ({
    at: m.index ?? 0,
    level: m[1] ? m[1].length : Number(m[3]),
    title: m[2] ?? m[4],
  }));
  const i = heads.findIndex((h) => re.test(h.title));
  if (i < 0) return null;
  const end = heads.slice(i + 1).find((h) => h.level <= heads[i].level)?.at ?? text.length;
  return text.slice(heads[i].at, end);
}

/** Policy text minus a GANTRY:AUTO block's markers (the compiled content stays). */
const autoBlock = (text: string, b: string) => new RegExp(`<!-- GANTRY:AUTO:${b} -->([\\s\\S]*?)<!-- /GANTRY:AUTO:${b} -->`).exec(text)?.[1] ?? null;

// ── retention ───────────────────────────────────────────────────────────────
/** Tables that pile up personal or operational data and need a cleanup schedule (user/account tables live until account deletion, PRIV-02). */
const RETENTION_TABLE =
  /(?:^|_)(?:logs?|audits?|events?|messages?|chats?|conversations?|sessions?|tokens?|notifications?|analytics|visits?|page_?views?|requests?|usages?|otps?|verifications?|attempts?|emails?_sent|history)(?:_|$)/;
const CLEANUP_HINT = /delete|deleteMany|destroy|purge|expire|ttl|cron/i;
const CLEANUP_FILE = /\.(?:sql|[cm]?[tj]s|py|go|rs|rb)$/;

interface RetentionTable {
  table: string;
  file: string;
  line: number;
  cleanup?: { file: string; line: number; period?: string };
}

/** Period text near a cleanup statement: `interval '30 days'`, `90 * DAY`, `days=30`. */
function periodNear(s: string): string | undefined {
  const iv = /interval\s*['"]\s*([\d.]+\s*\w+)['"]/i.exec(s)?.[1];
  if (iv) return iv.replace(/\s+/g, " ").trim();
  const n =
    /(\d+)\s*\*\s*(?:24\s*\*\s*60\s*\*\s*60(?:\s*\*\s*1000)?|86_?400(?:_?000)?|DAY|ONE_DAY|MS_PER_DAY)|days\s*=\s*(\d+)|subDays\([^,]+,\s*(\d+)\)|(\d+)\s*(days?|months?|years?)/i.exec(
      s,
    );
  if (!n) return undefined;
  if (n[5]) return `${n[4]} ${n[5].toLowerCase()}`;
  return `${n[1] ?? n[2] ?? n[3]} days`;
}

/** Cleanup sites by table (lowercase): SQL/pg_cron deletes with a date bound, ORM deleteMany/delete with lt/lte, TTL indexes. */
function cleanupSites(ctx: RepoContext): Map<string, { file: string; line: number; period?: string }> {
  const out = new Map<string, { file: string; line: number; period?: string }>();
  const prisma: Map<string, string> = (ctx as any).prismaModels ?? new Map();
  const drizzle: Map<string, string> = (ctx as any).drizzleVars ?? new Map();
  const tableOf = (name: string): string | undefined => {
    const l = name.toLowerCase();
    const s = snake(name);
    const mapped = prisma.get(name) ?? prisma.get(name[0].toLowerCase() + name.slice(1)) ?? drizzle.get(name);
    for (const c of [mapped, l, s, `${s}s`, `${l}s`, s.replace(/s$/, "")]) if (c && ctx.dbTables.has(c.toLowerCase())) return c.toLowerCase();
    return undefined;
  };
  const add = (raw: string, file: string, text: string, at: number, stmt: string) => {
    const t = tableOf(raw);
    if (t && !out.has(t)) out.set(t, { file, line: lineAt(text, at), period: periodNear(text.slice(at, at + stmt.length + 120)) });
  };
  for (const file of ctx.files.all) {
    if (!CLEANUP_FILE.test(file) || ctx.files.frontendComponents.includes(file)) continue;
    const text = ctx.getText(file);
    if (!CLEANUP_HINT.test(text)) continue;
    const scan = (re: RegExp) => {
      for (const m of text.matchAll(re)) add(m[1], file, text, m.index ?? 0, m[0]);
    };
    scan(/delete\s+from\s+(?:"?\w+"?\.)?"?(\w+)"?\s+where\b[^;$]*?(?:<|interval|now\(\)|current_date|current_timestamp)[^;$]*/gi);
    scan(/\.(\w+)\.deleteMany\(\s*\{\s*where\s*:[\s\S]{0,240}?\b(?:lt|lte)\s*:[^)]*/g);
    scan(/\.delete\(\s*(\w+)\s*\)\s*\.where\([\s\S]{0,240}?\b(?:lt|lte)\([^)]*\)?[^;]*/g);
    scan(/\.from\(\s*["'`](\w+)["'`]\s*\)\s*\.delete\(\)[\s\S]{0,240}?\.(?:lt|lte)\([^)]*\)/g);
    scan(/\bdelete\(\s*(\w+)\s*\)\s*\.where\([^)]*<[^)]*\)/g);
    scan(/\b(\w+)\.objects\.filter\([^)]*__lte?\s*=[^)]*\)\s*\.delete\(/g);
    scan(/\b(\w+)\.(?:createIndex|create_index)\([^)]*expireAfterSeconds[^)]*\)/g);
    scan(/\btable\s*=\s*["'`](\w+)["'`][\s\S]{0,200}?\bttl\b[^\n]*/gi);
  }
  return out;
}

export function retentionTables(ctx: RepoContext): RetentionTable[] {
  const tables = [...ctx.dbTables.values()].filter((t) => RETENTION_TABLE.test(snake(t.name)));
  if (!tables.length) return [];
  const sites = cleanupSites(ctx);
  return tables
    .map((t) => ({ table: t.name, file: t.file, line: t.line, cleanup: sites.get(t.name.toLowerCase()) }))
    .sort((a, b) => a.table.localeCompare(b.table));
}

// ── trackers ────────────────────────────────────────────────────────────────
const TRACKER_VENDORS = new Set([
  "posthog",
  "google-analytics",
  "mixpanel",
  "amplitude",
  "segment",
  "heap",
  "hotjar",
  "fullstory",
  "logrocket",
  "clarity",
  "meta-pixel",
  "tiktok-pixel",
  "linkedin-insight",
  "highlight",
  "hubspot",
]);
/** Script-tag trackers that never show up as a package. */
const TRACKER_SCRIPTS: Array<[string, RegExp, string[]]> = [
  ["Google Analytics", /googletagmanager\.com\/gtag|gtag\(\s*["']config|<GoogleAnalytics\b|@next\/third-parties\/google/, ["google analytics", "gtag"]],
  ["Google Tag Manager", /googletagmanager\.com\/gtm\.js|<GoogleTagManager\b/, ["google tag manager", "gtm"]],
  ["Meta Pixel", /connect\.facebook\.net\/[^"'`]*fbevents|\bfbq\(\s*["']init/, ["meta pixel", "facebook pixel", "meta"]],
  ["Hotjar", /static\.hotjar\.com|\bhj\(\s*["']/, ["hotjar"]],
  ["Microsoft Clarity", /clarity\.ms\/tag/, ["clarity"]],
  ["TikTok Pixel", /analytics\.tiktok\.com/, ["tiktok"]],
  ["LinkedIn Insight Tag", /snap\.licdn\.com/, ["linkedin"]],
];
const SENTRY_REPLAY = /replayIntegration\s*\(|new\s+(?:Sentry\.)?Replay\s*\(|Sentry\.Replay\b/;

interface Tracker {
  name: string;
  /** Lowercase names any of which, in the cookie section, counts as disclosure. */
  aliases: string[];
  file: string;
  line: number;
  evidence: string;
}

const strip = (n: string) =>
  n
    .replace(/\s*\(.*?\)\s*/g, " ")
    .replace(/,?\s*(Inc\.?|LLC|L\.L\.C\.|Ltd\.?|Limited|GmbH|Corp(oration)?\.?|B\.V\.|plc|AB)\.?$/i, "")
    .trim();

/** Analytics, replay and ad trackers the code loads, with where. */
export function trackers(ctx: RepoContext): Tracker[] {
  const out: Tracker[] = [];
  const code = [...ctx.files.frontendComponents, ...ctx.files.all.filter((f) => /\.html?$|instrumentation[\w-]*\.[tj]s$|sentry\.\w+\.config\.[tj]s$/.test(f))];
  const firstHit = (re: RegExp) => {
    for (const f of code) {
      const t = ctx.getText(f);
      const m = re.exec(t);
      if (m) return { file: f, line: lineAt(t, m.index), evidence: t.split("\n")[lineAt(t, m.index) - 1].trim() };
    }
    return null;
  };
  for (const s of ctx.detectedSubprocessors) {
    if (!TRACKER_VENDORS.has(s.id)) continue;
    const name = strip(s.entityName);
    const pkg = s.pkg.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    const at = firstHit(new RegExp(`from\\s+["'\`]${pkg}["'\`]|require\\(\\s*["'\`]${pkg}["'\`]`)) ?? {
      file: "package.json",
      line: ctx.dependencies.get(s.pkg)?.declaredLine ?? 1,
      evidence: `${s.pkg} (${s.detectedVia ?? "dependency"})`,
    };
    out.push({ name, aliases: [name.toLowerCase(), s.id.replace(/-/g, " ")], ...at });
  }
  for (const [name, re, aliases] of TRACKER_SCRIPTS) {
    if (out.some((t) => t.aliases.includes(name.toLowerCase()))) continue;
    const at = firstHit(re);
    if (at) out.push({ name, aliases: [name.toLowerCase(), ...aliases], ...at });
  }
  if (ctx.detectedSubprocessors.some((s) => s.id === "sentry")) {
    const at = firstHit(SENTRY_REPLAY);
    if (at) out.push({ name: "Sentry Session Replay", aliases: ["sentry"], ...at });
  }
  return out;
}

/** The text a tracker must be named in: a cookie policy doc, else the cookie/tracking section of the privacy policy. */
export function cookieText(ctx: RepoContext): { file: string; text: string } | null {
  const doc =
    ctx.files.legalDocs.find((f) => /cookie/i.test(f)) ??
    ctx.files.all.find((f) => /(^|\/)(?:app|pages|routes)\/(?:.*\/)?cookies?(?:-policy)?\/(?:page|\+page)\.\w+$/.test(f));
  if (doc) return { file: doc, text: ctx.getText(doc) };
  const p = privacyPolicy(ctx);
  if (!p) return null;
  const s = section(p.text, /cookie|tracker|tracking technolog|analytics/i) ?? autoBlock(p.text, "COOKIES");
  return s ? { file: p.file, text: s } : null;
}

// ── EU / California reach ───────────────────────────────────────────────────
const EU_LOCALE = "(?:de|fr|es|it|nl|pl|pt|sv|da|fi|cs|el|hu|ro|sk|sl|bg|hr|et|lv|lt|ga|mt|nb|no|is|en-GB|en-IE)";
const LOCALE_FILE = new RegExp(`(^|/)(?:messages|locales?|i18n|lang|translations)/${EU_LOCALE}(?:[-_][A-Z]{2})?(?:\\.json|\\.ya?ml|\\.po|/)`);
const LOCALE_CONFIG = new RegExp(`locales\\s*:\\s*\\[[^\\]]*["'\`]${EU_LOCALE}(?:-[A-Z]{2})?["'\`]`);
const CURRENCY = /currency\s*:\s*["'`](?:eur|gbp)["'`]|["'`](?:eur|gbp)["'`]\s*[,)]|[€£]\s?\d/i;
const REGION =
  /\beu-(?:west|central|north|south)-\d\b|\beurope-\w+?\d\b|["'](?:fra1|cdg1|dub1|arn1|lhr1)["']|primary_region\s*=\s*["'](?:fra|ams|cdg|lhr|arn|mad|waw|otp)["']|region:\s*frankfurt|eu\.i\.posthog\.com|\.eu\.auth0\.com|api\.eu\./;
const REGION_FILE = /^(?:vercel\.json|fly\.toml|render\.yaml|netlify\.toml|wrangler\.toml|supabase\/config\.toml|\.env(?:\.[\w.]+)?)$|\.tf$/;
const LAW = /\bGDPR\b|General Data Protection Regulation|\bUK GDPR\b|\bCCPA\b|\bCPRA\b|California Consumer Privacy/;

/** Why EU/UK GDPR or CCPA likely applies (empty = no signal). */
export function euCaSignals(ctx: RepoContext): string[] {
  const out: string[] = [];
  const loc =
    ctx.files.all.find((f) => LOCALE_FILE.test(f)) ??
    ctx.files.all.find((f) => /^(?:next|nuxt|astro)\.config\.\w+$|i18n\.config\.\w+$/.test(f) && LOCALE_CONFIG.test(ctx.getText(f)));
  if (loc) out.push(`EU locale (${loc})`);
  const region = ctx.files.all.find((f) => REGION_FILE.test(f) && REGION.test(ctx.getText(f)));
  if (region) out.push(`EU region (${REGION.exec(ctx.getText(region))?.[0]} in ${region})`);
  else {
    const host = ctx.files.frontendComponents.find((f) => REGION.test(ctx.getText(f)));
    if (host) out.push(`EU data region (${host})`);
  }
  const cur = [...ctx.files.serverRoutesAndActions, ...ctx.files.frontendComponents].find((f) => CURRENCY.test(ctx.getCode(f).noComments));
  if (cur) out.push(`EUR/GBP pricing (${cur})`);
  const law = ctx.files.legalDocs.find((f) => LAW.test(ctx.getText(f)));
  if (law) out.push(`GDPR/CCPA named in ${law}`);
  return out;
}

// ── data-subject requests ───────────────────────────────────────────────────
const DSR_CONTACT =
  /[\w.+-]+@[\w-]+\.[\w.-]+|mailto:|privacy[- ]request|data[- ]request|request form|\/dsr\b|contact (?:us|our (?:privacy|data protection)|the DPO)/i;
const DSR_WINDOW =
  /(?:respond|reply|answer|fulfil|fulfill|complete|action|process|handle)\w*\b[^.\n]{0,100}?\bwithin\s+(?:\d+|one|a|thirty|forty-five)\s+(?:calendar\s+|business\s+|working\s+)?(?:days?|months?)|\b(?:30|45|thirty|forty-five)\s+days?\s+(?:of|after|from)\s+(?:receiving\s+)?(?:your|the|a)\s+(?:verified\s+)?request/i;
const DSR_ROUTE = /export|download[\w-]*data|data[-_]?(?:export|request)|dsr|gdpr|privacy[-_]request|portability/i;

export function dsrFacts(ctx: RepoContext) {
  const docs = [...new Set([...ctx.files.legalDocs, ...(privacyPolicy(ctx) ? [privacyPolicy(ctx)!.file] : [])])];
  const text = docs.map((f) => ctx.getText(f)).join("\n");
  const route = ctx.routes.find(
    (r) => DSR_ROUTE.test(r.urlPath) || DSR_ROUTE.test(r.handlerName ?? "") || (r.method === "DELETE" && /account|\/user\b|\/me\b|profile/i.test(r.urlPath)),
  );
  return { contact: DSR_CONTACT.test(text), window: DSR_WINDOW.test(text), route: route ? `${route.method} ${route.urlPath}` : null };
}

// ── shipped artifacts ───────────────────────────────────────────────────────
/** What the repo distributes to users (binary, desktop/mobile app, public image, CLI), or null for a hosted-only app. */
export function shippedArtifact(ctx: RepoContext): string | null {
  const dep = (n: string) => ctx.dependencies.has(n);
  if (ctx.files.all.some((f) => /(^|\/)src-tauri\/tauri\.conf\.json5?$|(^|\/)src-tauri\/Cargo\.toml$/.test(f))) return "Tauri desktop app";
  if (dep("electron") || dep("electron-builder") || dep("@electron-forge/cli")) return "Electron desktop app";
  if (dep("expo") || dep("react-native") || ctx.files.all.some((f) => /^(?:ios\/[^/]+\.xcodeproj|android\/app\/build\.gradle)/.test(f))) return "mobile app";
  if (ctx.files.all.some((f) => /^pubspec\.yaml$/.test(f))) return "Flutter app";
  const pkg = ctx.packageJson;
  if (pkg?.bin && !pkg.private) return `CLI (${typeof pkg.bin === "string" ? pkg.name : Object.keys(pkg.bin).join(", ")})`;
  const wf = ctx.files.all.filter((f) => /^\.github\/workflows\/.+\.ya?ml$/.test(f) || f === ".gitlab-ci.yml");
  for (const f of wf) {
    const t = ctx.getText(f);
    if (/docker\/build-push-action[\s\S]{0,400}?push:\s*true|\bdocker\s+push\b/.test(t)) return `public Docker image (${f})`;
    if (/goreleaser|bun\s+build\s+[^\n]*--compile|pkg\s+\.|cargo\s+dist|electron-builder|tauri-action|softprops\/action-gh-release/.test(t))
      return `release binaries (${f})`;
  }
  if (ctx.files.all.some((f) => /^\.goreleaser\.ya?ml$/.test(f))) return "release binaries (.goreleaser.yml)";
  return null;
}

export const NOTICES_FILE =
  /(^|\/)(?:THIRD[-_]PARTY[-_]NOTICES|THIRD[-_]PARTY[-_]LICENSES|NOTICES?|ATTRIBUTIONS?|OSS[-_]LICENSES|licenses)(?:\.(?:md|txt|html|json))?$/i;
