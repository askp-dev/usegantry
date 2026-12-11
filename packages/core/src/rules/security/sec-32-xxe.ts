import { defineRule } from "../helpers";

/** XML External Entity (XXE): an XML parser configured to expand external entities / DTDs. An attacker sends XML
 * with `<!DOCTYPE … <!ENTITY x SYSTEM "file:///etc/passwd">>` and the parser reads local files, makes SSRF
 * requests, or hangs on a billion-laughs expansion. Parse XML with entity expansion off (or `defusedxml`). */
const XXE_ON =
  /\bnoent\s*:\s*true|\breplaceEntities\s*:\s*true|\bexpandEntities\b|\bresolveExternals\s*:\s*true|\bresolve_entities\s*=\s*True|\bno_network\s*=\s*False|\bload_dtd\s*=\s*True|external_general_entities\s*=\s*True|setFeature\([^)]*external-general-entities[^)]*true|XMLParser\([^)]*resolve_entities\s*=\s*True/i;
/** Using a hardened parser means the unsafe flags above aren't the real config. */
const DEFUSED = /\bdefusedxml\b|defuse_stdlib|forbid_dtd\s*=\s*True/;
const SKIP_FILE = /(?:^|\/)(?:test|tests|__tests__|fixtures?)\/|\.test\.|\.spec\./;

export const sec32Xxe = defineRule({ id: "SEC-32", pillar: "SECURITY", severity: "HIGH", title: "XML Parser Expands External Entities (XXE)" }, (ctx, emit) => {
  for (const file of ctx.files.all) {
    const isPy = file.endsWith(".py");
    if ((!/\.[mc]?[tj]sx?$/.test(file) && !isPy) || SKIP_FILE.test(file)) continue;
    const ci = ctx.getCode(file);
    const src = ci.noComments;
    if (!XXE_ON.test(src) || DEFUSED.test(src)) continue;
    const m = XXE_ON.exec(src);
    const at = m?.index ?? 0;
    const line = ci.lineOf(at);
    emit({
      file,
      line,
      evidence: `XML parser configured to expand external entities\n${ci.snippet(at, { after: 0 })}`,
      impact:
        "An attacker submits XML with a crafted DOCTYPE/ENTITY, and the parser reads local files (`file:///etc/passwd`), makes requests to internal services (SSRF, cloud metadata), or exhausts memory with a billion-laughs expansion.",
      agentRemediationPrompt: `In ${file}:${line}, turn entity expansion off: libxmljs — drop \`noent\`/\`replaceEntities\`; Python — parse with \`defusedxml\` (\`defusedxml.ElementTree\`) or set \`resolve_entities=False\`, \`no_network=True\`, \`load_dtd=False\`; Java SAX — disable \`external-general-entities\`/\`external-parameter-entities\` and set \`disallow-doctype-decl\` true.`,
    });
  }
});
