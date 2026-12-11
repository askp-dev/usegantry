import { defineRule } from "../helpers";

/** A password-reset / verification / invite link built from the request's Host (or X-Forwarded-Host) header.
 * Those headers are attacker-controlled, so an attacker who requests a reset for a victim can make the emailed
 * link point at their own domain and capture the token when the victim clicks it. The base URL must be a
 * server-side constant / config value, never a request header. */
const HOST_HEADER =
  /\bheaders(?:\(\))?\s*(?:\.get\(\s*["'`]|\[\s*["'`])\s*(?:x-forwarded-host|host)\b|\breq(?:uest)?\.headers\.host\b|\brequest\.(?:host|url\.host)\b|\bget_host\s*\(/i;
/** The header value is used to build a link. */
const URL_CONTEXT = /https?:\/\/|:\/\/|\$\{[^}]*\b(?:host)\b|\b(?:url|link|href|origin|baseUrl|base_url|domain)\b/i;
/** The link is security-sensitive (a token the attacker wants). */
const SENSITIVE = /reset|verif|confirm|magic|invite|activat|password|callback|\btoken\b|set-?password|onboard/i;
const SKIP_FILE = /(?:^|\/)(?:test|tests|__tests__|fixtures?)\/|\.test\.|\.spec\./;

export const sec30HostHeaderUrl = defineRule(
  { id: "SEC-30", pillar: "SECURITY", severity: "HIGH", title: "Security Link Built From the Host Header (Host-Header Poisoning)" },
  (ctx, emit) => {
    for (const file of ctx.files.all) {
      const isPy = file.endsWith(".py");
      if ((!/\.[mc]?[tj]sx?$/.test(file) && !isPy) || SKIP_FILE.test(file)) continue;
      const ci = ctx.getCode(file);
      const src = ci.noComments;
      if (!HOST_HEADER.test(src) || !SENSITIVE.test(src)) continue;
      for (const m of ci.findAll(new RegExp(HOST_HEADER.source, "gi"), "noComments")) {
        const around = ci.slice(Math.max(0, m.index - 100), Math.min(src.length, m.index + 160), "noComments");
        if (!URL_CONTEXT.test(around)) continue;
        const line = ci.lineOf(m.index);
        emit({
          file,
          line,
          evidence: `security link built from the Host header\n${ci.snippet(m.index, { after: 0 })}`,
          impact:
            "The Host / X-Forwarded-Host header is attacker-controlled. An attacker who triggers a password reset for a victim can make the emailed link point at their own domain and steal the reset token when the victim clicks it — full account takeover.",
          agentRemediationPrompt: `In ${file}:${line}, build the link from a trusted server-side base URL (a constant or \`APP_URL\`/\`PUBLIC_URL\` config), never the request's Host header. If you must support multiple hosts, validate the header against an explicit allowlist first.`,
        });
        break;
      }
    }
  },
);
