import { defineRule } from "../helpers";
import { uploadSites } from "../uploads";

/** A server-side type allowlist (MIME or extension). */
const ALLOWLIST_RE =
  /\bALLOWED_\w+|\ballowed(?:Types|Mime\w*|Ext\w*|ContentTypes)\b|\bACCEPTED_\w+|\.type\s*(?:===|!==)|\.(?:type|mimetype|content_type)\s*\)|\.(?:includes|has)\s*\(\s*\w+\.(?:type|mimetype|content_type)\b|\.(?:type|mimetype)\.startsWith\s*\(|\bfileFilter\b|\bcontent_type\s+(?:not\s+)?in\b|\.endsWith\s*\(\s*["'`]\.\w+|\bextname\s*\([^)]*\)\s*(?:===|!==|\))/;
/** Magic-byte sniffing of the actual bytes. */
const MAGIC_RE =
  /\bfileTypeFrom\w+\s*\(|\bfiletype\.guess\w*\s*\(|\bmagic\.from_\w+\s*\(|\bsniff\w*\s*\(|\bdetectMime\w*\s*\(|\bmagicBytes\w*\s*\(|\bimghdr\.what\s*\(/;
/** The client-supplied file name. */
const CLIENT_NAME_RE = /\.(?:name|originalname|filename|originalFilename)\b/;

export const sec16UploadValidation = defineRule(
  { id: "SEC-16", pillar: "SECURITY", severity: "HIGH", title: "File Upload Without Type and Content Validation" },
  (ctx, emit) => {
    for (const s of uploadSites(ctx)) {
      const { ci, a, b, file } = s;
      if (!s.stores.length) continue;
      const body = ci.slice(a, b, "noComments");
      const allow = ALLOWLIST_RE.test(body);
      const magic = MAGIC_RE.test(body);
      // `contentType: file.type` copies the client's claim into storage, which then serves it with that type.
      const copiedType = /\b(?:contentType|ContentType|content_type)\s*[:=]\s*\w+\.(?:type|mimetype|content_type)\b/.exec(body);
      const traversal = s.stores.find((at) => {
        const open = ci.masked.indexOf("(", at);
        const close = open >= 0 ? ci.matchClose(open) : -1;
        const args = close > open ? ci.slice(open + 1, close, "noComments") : "";
        // The path is the first argument (fs, Supabase, Blob) or the S3 `Key`.
        const first = /\bKey\s*:\s*([^,}\n]+)/.exec(args)?.[1] ?? args.split(",")[0] ?? "";
        // One hop through `const path = \`uploads/\${file.name}\``.
        const id = /^\s*([\w$]+)\s*$/.exec(first)?.[1];
        const expr = (id && new RegExp(`\\b(?:const|let|var)\\s+${id.replace(/\$/g, "\\$")}\\s*=\\s*([^;\\n]+)`).exec(body)?.[1]) || first;
        return CLIENT_NAME_RE.test(expr) && !/\b(?:basename|secure_filename|sanitize\w*|slugify)\b/.test(expr);
      });
      const problems = [
        !allow && !magic && "no MIME/extension allowlist or magic-byte check",
        traversal !== undefined && "the storage path is built from the client filename",
        copiedType && !magic && "the stored contentType is copied from the client",
      ].filter(Boolean) as string[];
      if (!problems.length) continue;
      const at = traversal ?? s.stores[0];
      const line = ci.lineOf(at);
      emit({
        file,
        line,
        severity: traversal !== undefined ? "CRITICAL" : "HIGH",
        evidence: `${problems.join("; ")}\n${ci.snippet(at, { after: 0 })}`,
        impact:
          traversal !== undefined
            ? "The client chooses the file name used as the storage path, so `../../` names can overwrite other users' files or server files, and any file type is accepted."
            : "Any file type is stored and later served from your domain, so an attacker can upload HTML/SVG with script (stored XSS) or malware disguised as an image.",
        agentRemediationPrompt: `In ${file}:${line}, before storing: (1) read the first bytes and check the real type (\`const t = await fileTypeFromBuffer(buf)\` from file-type, or python-magic) against an allowlist like \`["image/png","image/jpeg","application/pdf"]\`; (2) store under a server-generated key (\`\${crypto.randomUUID()}.\${t.ext}\`), never \`file.name\`; (3) set \`contentType: t.mime\` from the sniffed type, not \`file.type\`.`,
      });
    }
  },
);
