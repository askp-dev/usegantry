import { defineRule, refersTo, taintedVars } from "../helpers";

/** DOM-based XSS: a value the attacker controls through the URL (`location.hash`/`.search`/`.href`, `URLSearchParams`,
 * `document.referrer`, `window.name`) flows into an HTML/script sink (`innerHTML`, `outerHTML`, `insertAdjacentHTML`,
 * `document.write`, `eval`, `new Function`, jQuery `.html()`) with no sanitisation. SEC-12 covers framework HTML
 * sinks (`dangerouslySetInnerHTML`, `{@html}`); this covers raw DOM sinks that never touch the server. */
const DOM_SOURCE =
  /\blocation\.(?:hash|search|href|pathname)\b|\bdocument\.(?:URL|documentURI|referrer|baseURI)\b|\bwindow\.name\b|\bURLSearchParams\b|\blocation\s*\[|\bnew\s+URL\s*\(\s*location\b/;
const SANITIZED = /DOMPurify\.sanitize|\bsanitize\w*\s*\(|\bpurify\b|\bescapeHtml\b|\bencodeURI(?:Component)?\s*\(\s*$/;
const SKIP_FILE = /(?:^|\/)(?:test|tests|__tests__|fixtures?)\/|\.test\.|\.spec\.|\/node_modules\//;
const SINKS: RegExp[] = [
  /\.(?:innerHTML|outerHTML)\s*=\s*([^;\n]+)/g,
  /\.insertAdjacentHTML\s*\([^,]+,\s*([^)]+)\)/g,
  /\bdocument\.write(?:ln)?\s*\(([^)]+)\)/g,
  /\beval\s*\(([^)]+)\)/g,
  /\bnew\s+Function\s*\(([^)]+)\)/g,
  /\$\([^)]*\)\.html\s*\(([^)]+)\)/g,
];

export const client04DomXss = defineRule(
  { id: "CLIENT-04", pillar: "SECURITY", severity: "HIGH", title: "DOM-Based XSS (URL Data Into an HTML/Script Sink)" },
  (ctx, emit) => {
    for (const file of ctx.files.all) {
      if (!/\.[mc]?[tj]sx?$/.test(file) || SKIP_FILE.test(file)) continue;
      const ci = ctx.getCode(file);
      const src = ci.noComments;
      if (!DOM_SOURCE.test(src)) continue;
      const tainted = taintedVars(ci, 0, src.length, [], DOM_SOURCE);
      for (const re of SINKS) {
        for (const m of ci.findAll(re, "noComments")) {
          const value = (m[1] ?? "").trim();
          if (!value || SANITIZED.test(value)) continue;
          if (!DOM_SOURCE.test(value) && !refersTo(value, tainted)) continue;
          const line = ci.lineOf(m.index);
          emit({
            file,
            line,
            evidence: `URL-controlled value into an HTML/script sink\n${ci.snippet(m.index, { after: 0 })}`,
            impact:
              "An attacker crafts a URL (hash/query) that, when a victim opens it, injects script into the page — stealing the session, keystrokes or CSRF tokens. No server round-trip is involved, so server-side filters never see it.",
            agentRemediationPrompt: `In ${file}:${line}, don't put URL data into HTML. Use \`textContent\` (or React state) instead of \`innerHTML\`, drop \`document.write\`/\`eval\`, and if HTML is truly required sanitise with DOMPurify first and validate the value against an allowlist.`,
          });
          break;
        }
      }
    }
  },
);
