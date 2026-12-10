/** Upload handlers (Sprint 20, SEC-16 / FIN-04): server functions that receive a client file and where they store it. */
import type { CodeIndex } from "../context/code-index";
import type { RepoContext } from "../context/types";
import { UPLOAD_BODY_RE } from "./route-class";

export interface UploadSite {
  file: string;
  ci: CodeIndex;
  /** Function body range. */
  a: number;
  b: number;
  /** Where the file is received (formData / multer / UploadFile). */
  at: number;
  /** Storage writes in the function (fs, S3, Supabase Storage, Vercel Blob). */
  stores: number[];
}

const STORE_RE =
  /\b(?:fs\.|fsp\.)?(?:writeFile|writeFileSync|createWriteStream)\s*\(|\bBun\.write\s*\(|\.upload\s*\(|\bPutObjectCommand\s*\(|\bnew\s+Upload\s*\(|(?<![\w.])put\s*\(|\bupload_fileobj\s*\(|\bput_object\s*\(|\bshutil\.copyfileobj\s*\(|\.save\s*\(\s*(?:os\.path\.join|f["'])/;
const RECEIVE_RE = /\.formData\s*\(|\bmulter\s*\(|\bbusboy\s*\(|\bUploadFile\b|\breq\.files?\b|\brequest\.files\b|\bformidable\s*\(/;

const cache = new WeakMap<RepoContext, UploadSite[]>();

export function uploadSites(ctx: RepoContext): UploadSite[] {
  const hit = cache.get(ctx);
  if (hit) return hit;
  const out: UploadSite[] = [];
  for (const file of ctx.files.serverRoutesAndActions) {
    const ci = ctx.getCode(file);
    if (!RECEIVE_RE.test(ci.masked)) continue;
    const fns = ci.functions().filter((f) => !ci.functions().some((g) => g !== f && g.bodyStart < f.bodyStart && g.bodyEnd >= f.bodyEnd));
    for (const fn of fns.length ? fns : [{ bodyStart: 0, bodyEnd: ci.text.length }]) {
      const body = ci.slice(fn.bodyStart, fn.bodyEnd, "masked");
      const recv = body.search(RECEIVE_RE);
      // A python handler receives `UploadFile` in its signature.
      const sig = "paramsStart" in fn ? ci.slice(fn.paramsStart, fn.bodyStart, "masked") : "";
      if (recv < 0 && !/\bUploadFile\b/.test(sig)) continue;
      if (!UPLOAD_BODY_RE.test(body) && !/\bUploadFile\b/.test(sig) && !STORE_RE.test(body)) continue;
      const stores = [...body.matchAll(new RegExp(STORE_RE.source, "g"))].map((m) => fn.bodyStart + m.index);
      out.push({ file, ci, a: fn.bodyStart, b: fn.bodyEnd, at: fn.bodyStart + Math.max(0, recv), stores });
    }
  }
  cache.set(ctx, out);
  return out;
}
