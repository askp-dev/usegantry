import { defineRule } from "../helpers";

const EXT = "{tsx,jsx,ts,js}";
/** Error UIs whose source we check for leaked messages/stacks. */
const ERROR_UI = /(?:^|\/)(?:app\/(?:.*\/)?(?:global-)?error|pages\/(?:_error|500))\.[jt]sx?$|(?:^|\/)routes\/(?:.*\/)?\+error\.svelte$/;

export const ops18ErrorStates = defineRule(
  { id: "OPS-18", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "Missing 404, Error and Loading States", scope: "repo" },
  (ctx, emit) => {
    const has = (pattern: string) => ctx.glob(pattern).length > 0;
    const gaps: Array<{ file: string; missing: string[]; fix: string }> = [];
    if (ctx.framework === "nextjs") {
      for (const root of ["app", "src/app"]) {
        if (!has(`${root}/layout.${EXT}`) && !has(`${root}/page.${EXT}`)) continue;
        const missing = ["not-found", "error", "global-error", "loading"].filter((n) => !has(`${root}/${n}.${EXT}`)).map((n) => `${root}/${n}.tsx`);
        if (missing.length)
          gaps.push({
            file: ctx.glob(`${root}/layout.${EXT}`)[0] ?? ctx.glob(`${root}/page.${EXT}`)[0],
            missing,
            fix: `create ${missing.join(", ")}: \`not-found.tsx\` renders a branded 404 with a link home; \`error.tsx\` (\`"use client"\`, props \`{ error, reset }\`) shows a friendly message and a retry button that calls \`reset()\`, logs \`error.digest\` to the error tracker and never renders \`error.message\`; \`global-error.tsx\` does the same with its own \`<html><body>\`; \`loading.tsx\` renders a skeleton.`,
          });
      }
      for (const root of ["pages", "src/pages"]) {
        if (!ctx.files.all.some((f) => f.startsWith(`${root}/`) && !f.startsWith(`${root}/api/`))) continue;
        const missing = ["404", "500"].filter((n) => !has(`${root}/${n}.${EXT}`)).map((n) => `${root}/${n}.tsx`);
        if (missing.length)
          gaps.push({
            file: ctx.glob(`${root}/_app.${EXT}`)[0] ?? missing[0],
            missing,
            fix: `create ${missing.join(" and ")} rendering a branded page with a link home (and no error details).`,
          });
      }
    } else if (ctx.framework === "sveltekit" && !has("src/routes/+error.svelte"))
      gaps.push({
        file: ctx.glob("src/routes/+layout.svelte")[0] ?? "src/routes/+error.svelte",
        missing: ["src/routes/+error.svelte"],
        fix: "create `src/routes/+error.svelte` showing `$page.status` and a friendly message with a link home (customise the message in `handleError`, never return the raw error).",
      });
    for (const g of gaps)
      emit({
        file: g.file,
        line: 1,
        evidence: `missing ${g.missing.join(", ")}`,
        impact:
          "Bad URLs and thrown errors show users a blank screen or the framework's bare default page, and slow routes render nothing while they load, which reads as a broken product.",
        agentRemediationPrompt: g.fix.charAt(0).toUpperCase() + g.fix.slice(1),
      });

    // Error UIs that print the raw message or stack to users.
    for (const file of ctx.files.all) {
      if (!ERROR_UI.test(file)) continue;
      const ci = ctx.getCode(file);
      const leak = file.endsWith(".svelte") ? /\berror\??\.stack\b/ : /\b(?:error|err|e)\??\.(?:message|stack)\b/;
      const m = leak.exec(ci.masked);
      if (!m) continue;
      const line = ci.lineOf(m.index);
      emit({
        file,
        line,
        evidence: ci.snippet(m.index),
        impact:
          "The error page shows users the raw error text or stack trace, leaking file paths, query fragments and internals to anyone who can trigger an error.",
        agentRemediationPrompt: `In ${file}:${line}, render a generic message instead of \`${m[0]}\` (show \`error.digest\` as a reference id if useful) and send the real error to the error tracker.`,
      });
    }
  },
);
