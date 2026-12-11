// Post-build: writes build/_headers (Cloudflare static assets) with the security headers Gantry's own canary
// checks for (CAN-03 HSTS, CAN-04/09 CSP, CAN-05 frame + nosniff). SvelteKit prerenders one small inline
// bootstrap <script> per page, so script-src allows exactly those scripts by SHA-256 hash instead of
// 'unsafe-inline'. Run after `vite build` (the `build` script does this); re-running is idempotent.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BUILD = join(import.meta.dir, "../build");

function htmlFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return htmlFiles(p);
    return name.endsWith(".html") ? [p] : [];
  });
}

const hashes = new Set<string>();
for (const file of htmlFiles(BUILD)) {
  const html = readFileSync(file, "utf8");
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
    if (!m[1].trim()) continue;
    hashes.add(`'sha256-${createHash("sha256").update(m[1], "utf8").digest("base64")}'`);
  }
  if (/\son[a-z]+=["']/i.test(html)) throw new Error(`${file}: inline event handler would be blocked by the CSP`);
}

const csp = [
  "default-src 'self'",
  `script-src 'self' ${[...hashes].sort().join(" ")}`,
  // Svelte sets style attributes at runtime; styles can't run code, so inline styles stay allowed.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  // The install switcher reads the latest release tag from GitHub.
  "connect-src 'self' https://api.github.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

const headers = `/*
  Strict-Transport-Security: max-age=63072000; includeSubDomains
  Content-Security-Policy: ${csp}
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
  Cross-Origin-Opener-Policy: same-origin

/_app/immutable/*
  Cache-Control: public, max-age=31536000, immutable
`;

for (const line of headers.split("\n")) if (line.length > 2000) throw new Error("_headers line over Cloudflare's 2,000-char limit");
writeFileSync(join(BUILD, "_headers"), headers);
console.log(`_headers: CSP with ${hashes.size} inline-script hash(es)`);
