import { defineRule, hasAttr, lineAt, openingTags } from "../helpers";

const CLICK = /onClick|on:click|onclick|@click|v-on:click/;
const NON_INTERACTIVE = /^(div|span|li|p|section|article|td|tr|img|main|header|footer|label)$/;
const CONTROLS = /^(input|textarea|select)$/;
const LABEL_ATTR = /aria-label|aria-labelledby|title/;
const OUTLINE_NONE = /outline\s*:\s*(?:none|0)\b/;
const FOCUS_RING = /focus-visible|focus:(?:ring|outline|border|shadow)|focus-within:/;

export const a11y01InteractiveDom = defineRule(
  { id: "A11Y-01", pillar: "FINOPS_OPS", severity: "MEDIUM", title: "EAA / ADA Lawsuit Triggers (Interactive A11y Blockers)" },
  (ctx, emit) => {
    for (const file of ctx.files.all) {
      if (!ctx.files.frontendComponents.includes(file) && !/\.html?$/.test(file)) continue;
      const text = ctx.getCode(file).noComments;
      const forIds = new Set([...text.matchAll(/(?:htmlFor|for)\s*=\s*["'{]\s*["']?([\w-]+)/g)].map((m) => m[1]));
      for (const t of openingTags(text, /^(?:[a-z]+|Image|Html)$/)) {
        let problem: string | null = null;
        let fix = "";
        if (NON_INTERACTIVE.test(t.tag) && t.tag !== "label" && CLICK.test(t.attrs) && !(hasAttr(t.attrs, /role/) && hasAttr(t.attrs, /tabIndex|tabindex/))) {
          problem = `<${t.tag}> with a click handler but no role/tabIndex (keyboard and screen-reader users can't activate it)`;
          fix = `replace the \`<${t.tag}>\` with \`<button type="button">\` (keep the handler and classes), or add \`role="button" tabIndex={0}\` plus an onKeyDown for Enter/Space`;
        } else if ((t.tag === "img" || t.tag === "Image") && !hasAttr(t.attrs, /alt/)) {
          problem = `<${t.tag}> without alt text`;
          fix = 'add a descriptive `alt="…"` (or `alt=""` if purely decorative)';
        } else if (CONTROLS.test(t.tag) && !/type\s*=\s*["']?(hidden|submit|button|reset|image)/.test(t.attrs) && !hasAttr(t.attrs, LABEL_ATTR)) {
          const id = /\bid\s*=\s*["'{]\s*["']?([\w-]+)/.exec(t.attrs)?.[1];
          const before = text.slice(0, t.start);
          const wrapped = before.lastIndexOf("<label") > before.lastIndexOf("</label>");
          if (!(id && forIds.has(id)) && !wrapped) {
            problem = `<${t.tag}> without an accessible label`;
            fix = `add a \`<label htmlFor="…">\` tied to the input's id, or an \`aria-label\``;
          }
        } else if ((t.tag === "html" || t.tag === "Html") && !hasAttr(t.attrs, /lang/)) {
          problem = `<${t.tag}> without a lang attribute (screen readers guess the language and mispronounce everything)`;
          fix = 'add `lang="en"` (or the page\'s language) to the root element';
        } else if (/^(?:video|audio)$/.test(t.tag) && hasAttr(t.attrs, /autoPlay|autoplay/) && !hasAttr(t.attrs, /muted|controls/)) {
          problem = `<${t.tag} autoplay> with sound and no controls (users can't pause or mute it)`;
          fix = "add `muted` (and `playsInline`) for background video, or `controls` so users can stop it";
        } else if (/tab[iI]ndex\s*=\s*\{?\s*["']?[1-9]/.test(t.attrs)) {
          problem = `<${t.tag}> with a positive tabIndex (it jumps the keyboard focus order)`;
          fix = "use `tabIndex={0}` (or remove it) and fix the order in the DOM instead";
        } else if (/\boutline-none\b/.test(t.attrs) && !FOCUS_RING.test(t.attrs)) {
          problem = `<${t.tag}> with outline-none and no focus-visible style (keyboard focus becomes invisible)`;
          fix = "add a replacement like `focus-visible:ring-2 focus-visible:ring-offset-2` next to `outline-none`";
        }
        if (!problem) continue;
        const line = lineAt(text, t.start);
        emit({
          file,
          line,
          evidence: `${text.split("\n")[line - 1].trim()}  // ${problem}`,
          impact: `${problem}. This is a WCAG 2.1 A failure and one of the patterns automated ADA/EAA demand-letter scanners look for.`,
          agentRemediationPrompt: `In ${file}:${line}, ${fix}.`,
        });
      }
    }
    // Stylesheets (and component <style> blocks) that remove the focus outline with no :focus-visible replacement.
    for (const file of ctx.files.all) {
      if (!/\.(?:css|scss|sass|less|svelte|vue)$/.test(file)) continue;
      const text = ctx.getText(file).replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
      const m = OUTLINE_NONE.exec(text);
      if (!m || text.includes(":focus-visible")) continue;
      const line = lineAt(text, m.index);
      emit({
        file,
        line,
        evidence: `${text.split("\n")[line - 1].trim()}  // outline removed with no :focus-visible style`,
        impact: "Keyboard users can't see which element has focus. That's a WCAG 2.4.7 (Focus Visible) failure and a common item in ADA/EAA demand letters.",
        agentRemediationPrompt: `In ${file}:${line}, keep \`outline: none\` only for mouse focus and add a visible replacement: \`:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }\` for the same selector.`,
      });
    }
  },
);
