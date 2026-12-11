import { defineRule } from "../helpers";

/** A `window.addEventListener("message", …)` / `onmessage` handler that acts on `event.data` without first
 * checking `event.origin` lets any page that can frame or open the app post messages it will trust — driving
 * navigation, state or postMessage-based RPC. Checked at file scope, so the origin guard may live in a helper. */
const MSG_LISTENER = /addEventListener\s*\(\s*["'`]message["'`]\s*,|\bon(?:message)\s*=\s*(?:function|\(|async|[A-Za-z_$])/g;
const ORIGIN_CHECK =
  /\.origin\s*[=!]==?|\borigin\s*[=!]==?|\bALLOWED_ORIGINS\b|\btrustedOrigins?\b|\bisAllowedOrigin\b|\bcheckOrigin\b|\.origin\s*\)\s*(?:\|\||&&|\?)|\.origin\s*\.(?:includes|startsWith)|new\s+URL\([^)]*\)\.origin/;
const USES_DATA = /\b(?:e|ev|evt|event|msg|message)\s*\.\s*data\b|\{\s*data\s*\}\s*=/;
const SKIP_FILE = /(?:^|\/)(?:test|tests|__tests__|fixtures?)\/|\.test\.|\.spec\.|\/node_modules\//;

export const client03PostMessageOrigin = defineRule(
  { id: "CLIENT-03", pillar: "SECURITY", severity: "HIGH", title: "postMessage Handler Without Origin Check" },
  (ctx, emit) => {
    for (const file of ctx.files.all) {
      if (!/\.[mc]?[tj]sx?$/.test(file) || SKIP_FILE.test(file)) continue;
      const ci = ctx.getCode(file);
      const src = ci.noComments;
      if (!/addEventListener\s*\(\s*["'`]message|onmessage\s*=/.test(src)) continue;
      if (ORIGIN_CHECK.test(src) || !USES_DATA.test(src)) continue; // guarded somewhere, or doesn't read the payload
      const m = [...ci.findAll(MSG_LISTENER, "noComments")][0];
      if (!m) continue;
      const line = ci.lineOf(m.index);
      emit({
        file,
        line,
        evidence: `message handler reads event.data with no event.origin check\n${ci.snippet(m.index, { after: 0 })}`,
        impact:
          "Any site that frames or opens this app can postMessage into it, and the handler trusts the payload — letting a malicious page trigger navigation, state changes or RPC-style actions, or exfiltrate data the handler echoes back.",
        agentRemediationPrompt: `In ${file}:${line}, reject messages from unexpected senders first: \`if (event.origin !== "https://trusted.example.com") return;\` (compare against an explicit allowlist, never a substring), and validate the shape of \`event.data\` before acting on it.`,
      });
    }
  },
);
