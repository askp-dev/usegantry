import { defineRule, lineAt } from "../helpers";
import { uploadSites } from "../uploads";

const SIZE_CHECK_RE =
  /\.size\s*[<>]=?|[<>]=?\s*\w+\.size\b|\bmaxFileSize\b|\bMAX_\w*(?:SIZE|BYTES)\b|\bmax_?(?:upload_?)?size\b|content-length|\bfileSize\s*:|\blimits\s*:\s*\{[^}]*fileSize|\bspool_max_size\b|\.size\s*>\s*|\bfile\.size\b[^\n]*(?:>|<)/i;
/** Next `serverActions.bodySizeLimit` above this many MB is treated as raised. */
const MAX_BODY_MB = 10;
const toMb = (n: number, unit: string) => (/g/i.test(unit) ? n * 1024 : /k/i.test(unit) ? n / 1024 : /^b?$/i.test(unit) ? n / 1048576 : n);

export const fin04UnboundedFileUpload = defineRule(
  { id: "FIN-04", pillar: "FINOPS_OPS", severity: "HIGH", title: "Unbounded File Upload Size" },
  (ctx, emit) => {
    for (const s of uploadSites(ctx)) {
      const { ci, a, b, file } = s;
      if (SIZE_CHECK_RE.test(ci.slice(a, b, "noComments"))) continue;
      // multer configured elsewhere in the file with limits.fileSize counts.
      if (/\bmulter\s*\(\s*\{[^)]*fileSize/.test(ci.noComments)) continue;
      const line = ci.lineOf(s.at);
      emit({
        file,
        line,
        evidence: `upload accepted with no size cap\n${ci.snippet(s.at, { after: 0 })}`,
        impact: "Anyone can upload multi-gigabyte files: the handler buffers them in memory (crashes) and you pay for the storage and egress.",
        agentRemediationPrompt: `In ${file}:${line}, reject large files before reading or storing them: \`if (file.size > 10 * 1024 * 1024) return new Response("Payload Too Large", { status: 413 });\` (multer: \`limits: { fileSize: 10 * 1024 * 1024 }\`; FastAPI: check \`file.size\` / Content-Length).`,
      });
    }

    for (const file of ctx.files.all) {
      // Raised Next.js server-action body limit.
      if (/(?:^|\/)next\.config\.(?:[mc]?js|ts)$/.test(file)) {
        const text = ctx.getText(file);
        const m = /bodySizeLimit\s*:\s*["'`]?(\d+(?:\.\d+)?)\s*([kmg]?b?)["'`]?/i.exec(text);
        if (m && toMb(Number(m[1]), m[2]) > MAX_BODY_MB) {
          const line = lineAt(text, m.index);
          emit({
            file,
            line,
            evidence: m[0],
            impact: `Server actions accept ${m[1]}${m[2]} request bodies, so every action (not just uploads) can be used to push huge payloads into memory.`,
            agentRemediationPrompt: `In ${file}:${line}, keep \`bodySizeLimit\` at ${MAX_BODY_MB}mb or less and send large files straight to storage with presigned uploads that carry a \`content-length-range\` condition.`,
          });
        }
        continue;
      }
      if (!/\.(?:[mc]?[tj]sx?|py)$/.test(file) || ctx.files.frontendComponents.includes(file)) continue;
      const ci = ctx.getCode(file);
      if (!/createPresignedPost|generate_presigned_post/.test(ci.masked)) continue;
      // Presigned POSTs without a content-length-range condition.
      for (const call of ci.calls(/\bcreatePresignedPost|\bgenerate_presigned_post|\.generate_presigned_post/)) {
        const args = ci.slice(call.openParen, call.closeParen, "noComments");
        if (/content-length-range/i.test(args)) continue;
        emit({
          file,
          line: call.line,
          evidence: `presigned upload with no content-length-range\n${ci.snippet(call.start, { after: 0 })}`,
          impact: "The presigned URL lets the browser upload any size straight to your bucket, so one user can fill storage and run up the bill.",
          agentRemediationPrompt: `In ${file}:${call.line}, add \`Conditions: [["content-length-range", 0, 10 * 1024 * 1024]]\` (Python: \`Conditions=[["content-length-range", 0, 10485760]]\`).`,
        });
      }
    }
  },
);
