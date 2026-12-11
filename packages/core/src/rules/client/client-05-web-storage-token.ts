import { defineRule } from "../helpers";

/** An auth token / JWT / API key stored in `localStorage` or `sessionStorage`. Web storage is readable by any
 * JavaScript on the origin, so a single XSS turns into full token theft and account takeover — unlike an
 * HttpOnly, Secure, SameSite cookie, which script cannot read. Non-secret values (theme, locale) are fine. */
const SENSITIVE = /token|jwt|bearer|secret|credential|refresh|access[_-]?token|session[_-]?id|\bsid\b|api[_-]?key|password|\bauth\b/i;
const SET_ITEM = /\b(?:window\.)?(?:local|session)Storage\.setItem\s*\(\s*([^,]+),\s*([^)]+)\)/g;
const PROP_SET = /\b(?:window\.)?(?:local|session)Storage(?:\.(\w+)|\[\s*(["'`][^"'`]+["'`])\s*\])\s*=\s*([^;\n]+)/g;
const SKIP_FILE = /(?:^|\/)(?:test|tests|__tests__|fixtures?)\/|\.test\.|\.spec\.|\/node_modules\//;

export const client05WebStorageToken = defineRule(
  { id: "CLIENT-05", pillar: "SECURITY", severity: "HIGH", title: "Auth Token Stored in Web Storage (localStorage / sessionStorage)" },
  (ctx, emit) => {
    for (const file of ctx.files.all) {
      if (!/\.[mc]?[tj]sx?$/.test(file) || SKIP_FILE.test(file)) continue;
      const ci = ctx.getCode(file);
      const src = ci.noComments;
      if (!/(?:local|session)Storage/.test(src)) continue;
      const hit = (index: number, label: string) => {
        const line = ci.lineOf(index);
        emit({
          file,
          line,
          evidence: `auth material in web storage: ${label}\n${ci.snippet(index, { after: 0 })}`,
          impact:
            "localStorage/sessionStorage is readable by any script on the origin, so one XSS (or a malicious dependency) exfiltrates the token and takes over the account. There is no HttpOnly protection.",
          agentRemediationPrompt: `In ${file}:${line}, keep the session in an HttpOnly, Secure, SameSite cookie set by the server (script can't read it). If a token must live client-side, keep it in memory only for the tab's lifetime, never in local/sessionStorage.`,
        });
      };
      for (const m of ci.findAll(SET_ITEM, "noComments")) {
        if (SENSITIVE.test(m[1]) || SENSITIVE.test(m[2])) hit(m.index, `setItem(${m[1].trim().slice(0, 32)}, …)`);
      }
      for (const m of ci.findAll(PROP_SET, "noComments")) {
        const key = m[1] ?? m[2] ?? "";
        if (SENSITIVE.test(key) || SENSITIVE.test(m[3] ?? "")) hit(m.index, `storage ${key.slice(0, 32)} = …`);
      }
    }
  },
);
