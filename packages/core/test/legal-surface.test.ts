import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildLegalManifest } from "../src/compilers/legal-compiler";
import { buildRepoContext } from "../src/context/builder";
import { imageSize } from "../src/context/images";
import type { RuleDefinition } from "../src/context/types";
import { audit } from "../src/engine";
import { a11y01InteractiveDom } from "../src/rules/finops-ops/a11y-01-interactive-dom";
import { seo01LaunchMeta } from "../src/rules/finops-ops/seo-01-launch-meta";
import { seo02StructuredData } from "../src/rules/finops-ops/seo-02-structured-data";
import { seo03ProdNoindex } from "../src/rules/finops-ops/seo-03-prod-noindex";
import { leg07RetentionSchedule } from "../src/rules/legal/leg-07-retention-schedule";
import { leg09DpaOnRecord } from "../src/rules/legal/leg-09-dpa-on-record";
import { leg10LicenseNotices } from "../src/rules/legal/leg-10-license-notices";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const pkg = JSON.stringify({ dependencies: { next: "15.1.0" } });
function repo(files: Record<string, string | Uint8Array>): string {
  const d = mkdtempSync(join(tmpdir(), "gantry-legal-"));
  dirs.push(d);
  for (const [rel, body] of Object.entries({ "package.json": pkg, ...files })) {
    mkdirSync(dirname(join(d, rel)), { recursive: true });
    writeFileSync(join(d, rel), body);
  }
  return d;
}
const run = async (rule: RuleDefinition, root: string) => rule.run(await buildRepoContext(root, { config: { offline: true } }));

/** Header-only PNG (signature + IHDR): enough for the dimension reader. */
function pngHeader(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
}

describe("image header reader", () => {
  test("PNG, GIF, JPEG (SOF after APP0) and WebP VP8X", () => {
    expect(imageSize(pngHeader(1200, 630))).toEqual({ format: "png", width: 1200, height: 630 });
    expect(imageSize(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x10, 0x00, 0x20, 0x00]))).toEqual({ format: "gif", width: 16, height: 32 });
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x76, 0x04, 0xb0, 0x03]);
    expect(imageSize(jpeg)).toEqual({ format: "jpeg", width: 1200, height: 630 });
    const webp = new Uint8Array(30);
    webp.set([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBPVP8X")]);
    webp.set([0xaf, 0x04, 0x00, 0x75, 0x02, 0x00], 24); // width-1 = 1199, height-1 = 629
    expect(imageSize(webp)).toEqual({ format: "webp", width: 1200, height: 630 });
  });
});

describe("SEO", () => {
  const layout = (extra = "") =>
    `export const metadata = { title: "X", description: "Y", openGraph: { images: ["/og.png"] }${extra} };\nexport default function L({ children }) { return <html lang="en"><body>{children}</body></html>; }`;

  test("SEO-01 flags a wrong-size OG image and passes 1200×630 with icons", async () => {
    const base = { "app/robots.ts": "export default () => ({})", "app/sitemap.ts": "export default () => []", "app/layout.tsx": layout() };
    const bad = await run(seo01LaunchMeta, repo({ ...base, "public/og.png": pngHeader(1000, 1000) }));
    expect(bad[0].evidence).toContain("OpenGraph image public/og.png is 1000×1000");
    expect(bad[0].evidence).toContain("favicon");
    const good = await run(
      seo01LaunchMeta,
      repo({ ...base, "public/og.png": pngHeader(1200, 630), "app/icon.png": pngHeader(32, 32), "app/apple-icon.png": pngHeader(180, 180) }),
    );
    expect(good).toEqual([]);
  });

  test("SEO-02 flags JSON-LD that fails to parse", async () => {
    const fs = await run(
      seo02StructuredData,
      repo({ "app/layout.tsx": layout(), "public/index.html": '<script type="application/ld+json">{"@type": "Organization",}</script>' }),
    );
    expect(fs.map((f) => f.evidence)).toEqual([expect.stringContaining("fails to parse")]);
  });

  test("SEO-03: env-gated noindex is fine; static Disallow: / and unguarded robots.ts fire", async () => {
    const gated = layout(', robots: process.env.VERCEL_ENV === "production" ? undefined : { index: false }');
    expect(await run(seo03ProdNoindex, repo({ "app/layout.tsx": gated }))).toEqual([]);
    const fs = await run(
      seo03ProdNoindex,
      repo({
        "app/layout.tsx": layout(", robots: { index: false, follow: false }"),
        "public/robots.txt": "User-agent: Googlebot\nAllow: /\n\nUser-agent: *\nDisallow: /\n",
        "app/robots.ts": 'export default function robots() { return { rules: { userAgent: "*", disallow: "/" } }; }',
      }),
    );
    expect(fs.map((f) => `${f.file}:${f.line}`).sort()).toEqual(["app/layout.tsx:1", "app/robots.ts:1", "public/robots.txt:5"]);
  });
});

test("A11Y-01 flags a root <html> with no lang", async () => {
  const fs = await run(
    a11y01InteractiveDom,
    repo({ "app/layout.tsx": "export default function L({ children }) { return <html><body>{children}</body></html>; }" }),
  );
  expect(fs.map((f) => f.evidence)).toEqual([expect.stringContaining("without a lang attribute")]);
});

describe("legal", () => {
  const schema = `model ChatMessage {\n  id String @id\n  userId String\n  content String\n  createdAt DateTime @default(now())\n  @@map("chat_messages")\n}\n`;

  test("LEG-07 flags a message table with no cleanup; a dated deleteMany clears it and feeds the RETENTION block", async () => {
    const open = await run(leg07RetentionSchedule, repo({ "prisma/schema.prisma": schema }));
    expect(open.map((f) => f.evidence)).toEqual([expect.stringContaining("chat_messages (prisma/schema.prisma): no scheduled cleanup")]);
    const root = repo({
      "prisma/schema.prisma": schema,
      "app/api/cron/purge/route.ts":
        "export async function GET() {\n  await prisma.chatMessage.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 90 * 86_400_000) } } });\n}\n",
    });
    expect(await run(leg07RetentionSchedule, root)).toEqual([]);
    const m = buildLegalManifest(await buildRepoContext(root, { config: { offline: true } }));
    expect(m.retention).toEqual([{ table: "chat_messages", period: "90 days", scheduled: true }]);
  });

  test("LEG-09: a stale DPA attestation drops to MEDIUM", async () => {
    const root = repo({
      "package.json": JSON.stringify({ dependencies: { stripe: "17.0.0" } }),
      "gantry.config.json": JSON.stringify({ attest: { dpas: { stripe: { value: { signed: true }, date: "2025-01-02" } } } }),
    });
    const fs = await run(leg09DpaOnRecord, root);
    expect(fs.map((f) => [f.severity, f.evidence.includes("older than 90 days")])).toEqual([["MEDIUM", true]]);
  });

  test("LEG-10: a Tauri app with no notices file fires; THIRD_PARTY_NOTICES.md clears it", async () => {
    const files = { "src-tauri/tauri.conf.json": "{}" };
    expect((await run(leg10LicenseNotices, repo(files))).map((f) => f.evidence)).toEqual([expect.stringContaining("ships a Tauri desktop app")]);
    expect(await run(leg10LicenseNotices, repo({ ...files, "THIRD_PARTY_NOTICES.md": "# Notices" }))).toEqual([]);
  });

  test("LEG-12 runs as a post-pass, and runs its dependencies itself when requested alone", async () => {
    const full = await audit("fixtures/vulnerable-saas", { config: { offline: true } });
    const alone = await audit("fixtures/vulnerable-saas", { config: { offline: true }, ruleIds: ["LEG-12"] });
    const show = (fs: typeof full.findings) => fs.filter((f) => f.ruleId === "LEG-12").map((f) => f.evidence);
    expect(show(full.findings)).toEqual([expect.stringContaining("IAC-04 infra/main.tf")]);
    expect(show(alone.findings)).toEqual(show(full.findings));
    expect(alone.rulesRun).toEqual(["LEG-12"]);
  });
});
