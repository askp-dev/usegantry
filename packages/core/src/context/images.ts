/** Image files the walk skips as binary: byte size from stat, dimensions from the PNG/JPEG/WebP/GIF header. */
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ImageAsset } from "./types";

export const IMAGE_EXT = /\.(png|jpe?g|webp|gif|avif|ico|svg)$/i;
const HEAD_BYTES = 65_536;

/** Width/height from the first bytes of a PNG, JPEG (first SOFn marker), WebP (VP8/VP8L/VP8X) or GIF. */
export function imageSize(b: Uint8Array): { format: ImageAsset["format"]; width?: number; height?: number } {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const ascii = (at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
  if (b.length >= 24 && b[0] === 0x89 && ascii(1, 3) === "PNG") return { format: "png", width: dv.getUint32(16), height: dv.getUint32(20) };
  if (b.length >= 10 && ascii(0, 3) === "GIF") return { format: "gif", width: dv.getUint16(6, true), height: dv.getUint16(8, true) };
  if (b.length >= 30 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") {
    const kind = ascii(12, 4);
    if (kind === "VP8 ") return { format: "webp", width: dv.getUint16(26, true) & 0x3fff, height: dv.getUint16(28, true) & 0x3fff };
    if (kind === "VP8L") {
      const bits = dv.getUint32(21, true);
      return { format: "webp", width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (kind === "VP8X") return { format: "webp", width: (b[24] | (b[25] << 8) | (b[26] << 16)) + 1, height: (b[27] | (b[28] << 8) | (b[29] << 16)) + 1 };
    return { format: "webp" };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return { format: "jpeg" };
      const marker = b[i + 1];
      // SOF0..SOF15, minus DHT (C4), JPG (C8) and DAC (CC)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
        return { format: "jpeg", height: dv.getUint16(i + 5), width: dv.getUint16(i + 7) };
      i += 2 + dv.getUint16(i + 2);
    }
    return { format: "jpeg" };
  }
  if (b.length >= 12 && ascii(4, 4) === "ftyp" && /avi[fs]/.test(ascii(8, 4))) return { format: "avif" };
  return { format: "other" };
}

/** Stat + header read for each image path (bounded read; unreadable files are dropped). */
export function readImages(root: string, paths: string[]): ImageAsset[] {
  const out: ImageAsset[] = [];
  const buf = new Uint8Array(HEAD_BYTES);
  for (const path of paths) {
    try {
      const abs = join(root, path);
      const bytes = statSync(abs).size;
      const ext = /\.(\w+)$/.exec(path)?.[1].toLowerCase();
      if (ext === "svg" || ext === "ico") {
        out.push({ path, bytes, format: ext });
        continue;
      }
      const fd = openSync(abs, "r");
      let n = 0;
      try {
        n = readSync(fd, buf, 0, HEAD_BYTES, 0);
      } finally {
        closeSync(fd);
      }
      out.push({ path, bytes, ...imageSize(buf.subarray(0, n)) });
    } catch {
      // vanished or unreadable: nothing to report on
    }
  }
  return out;
}
