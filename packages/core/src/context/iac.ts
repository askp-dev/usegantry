/**
 * Minimal Terraform/HCL reader: top-level blocks (`resource "aws_db_instance" "main" { … }`) with their
 * `key = value` attributes and nested blocks. No expressions are evaluated: values are kept as raw text
 * (quotes stripped). Multi-line lists and heredocs are kept as joined text.
 */
import type { RepoContext } from "./types";

export interface HclBlock {
  /** `resource`, `data`, `module`, … or the nested block / map attribute name (`settings`, `tags`). */
  kind: string;
  labels: string[];
  file: string;
  line: number;
  attrs: Record<string, string>;
  blocks: HclBlock[];
}

const OPEN = /^([\w-]+)((?:\s+(?:"[^"]*"|[\w-]+))*)\s*\{\s*(.*)$/;
const ATTR = /^([\w.-]+)\s*=\s*(.*)$/;

export function parseHcl(text: string, file: string): HclBlock[] {
  const root: HclBlock = { kind: "", labels: [], file, line: 0, attrs: {}, blocks: [] };
  const stack = [root];
  const lines = text.split("\n");
  let inComment = false;
  for (let i = 0; i < lines.length; i++) {
    let l = stripComments(lines[i]);
    if (inComment) {
      const end = l.indexOf("*/");
      if (end < 0) continue;
      inComment = false;
      l = l.slice(end + 2);
    }
    const c = l.indexOf("/*");
    if (c >= 0 && !l.includes("*/", c)) {
      inComment = true;
      l = l.slice(0, c);
    }
    l = l.replace(/\/\*.*?\*\//g, "").trim();
    if (!l) continue;
    const top = stack[stack.length - 1];
    if (l.startsWith("}")) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const attr = ATTR.exec(l);
    if (attr) {
      let [, key, value] = attr;
      if (value === "{" || (value.startsWith("{") && !value.includes("}"))) {
        // Map attribute (`tags = {`): read it like a nested block.
        const blk: HclBlock = { kind: key, labels: [], file, line: i + 1, attrs: {}, blocks: [] };
        top.blocks.push(blk);
        stack.push(blk);
        continue;
      }
      const heredoc = /^<<-?\s*(\w+)/.exec(value);
      if (heredoc) {
        const body: string[] = [];
        while (++i < lines.length && lines[i].trim() !== heredoc[1]) body.push(lines[i]);
        value = body.join("\n");
      } else if (unbalanced(value)) {
        const parts = [value];
        while (unbalanced(parts.join(" ")) && ++i < lines.length) parts.push(stripComments(lines[i]).trim());
        value = parts.join(" ");
      }
      top.attrs[key] = unquote(value);
      continue;
    }
    const open = OPEN.exec(l);
    if (!open) continue;
    const blk: HclBlock = {
      kind: open[1],
      labels: (open[2].match(/"[^"]*"|[\w-]+/g) ?? []).map(unquote),
      file,
      line: i + 1,
      attrs: {},
      blocks: [],
    };
    top.blocks.push(blk);
    // One-line block: `versioning { enabled = true }`.
    const rest = open[3].trim();
    if (rest.endsWith("}")) {
      for (const part of rest.slice(0, -1).split(/[;,]|\s{2,}/)) {
        const a = ATTR.exec(part.trim());
        if (a) blk.attrs[a[1]] = unquote(a[2]);
      }
    } else stack.push(blk);
  }
  return root.blocks;
}

/** Remove `#` / `//` comments outside strings. */
function stripComments(l: string): string {
  let q = false;
  for (let i = 0; i < l.length; i++) {
    const ch = l[i];
    if (ch === '"' && l[i - 1] !== "\\") q = !q;
    else if (!q && (ch === "#" || (ch === "/" && l[i + 1] === "/"))) return l.slice(0, i);
  }
  return l;
}

function unbalanced(v: string): boolean {
  let d = 0;
  for (const ch of v.replace(/"(?:[^"\\]|\\.)*"/g, "")) {
    if (ch === "[" || ch === "(") d++;
    else if (ch === "]" || ch === ")") d--;
  }
  return d > 0;
}

const unquote = (v: string) => v.trim().replace(/^"(.*)"$/s, "$1");

const cache = new WeakMap<RepoContext, HclBlock[]>();

/** Every top-level block of every `.tf` file in the repo (parsed once per context). */
export function iacBlocks(ctx: RepoContext): HclBlock[] {
  let out = cache.get(ctx);
  if (out) return out;
  out = [];
  for (const file of ctx.files.all) if (file.endsWith(".tf")) out.push(...parseHcl(ctx.getText(file), file));
  cache.set(ctx, out);
  return out;
}

/** `resource "<type>" "<name>"` blocks whose type matches. */
export const iacResources = (ctx: RepoContext, type: RegExp) => iacBlocks(ctx).filter((b) => b.kind === "resource" && type.test(b.labels[0] ?? ""));

/** First nested block of a kind (`settings`, `backup_configuration`, …). */
export const child = (b: HclBlock | undefined, kind: string) => b?.blocks.find((c) => c.kind === kind);

/** HCL boolean: `true`/`false`, or undefined when absent or an expression. */
export function bool(v: string | undefined): boolean | undefined {
  if (v === undefined) return undefined;
  return v === "true" ? true : v === "false" ? false : undefined;
}
