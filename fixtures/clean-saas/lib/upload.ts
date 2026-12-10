/** Magic-byte sniffing: trust the file's bytes, never its name or the browser's MIME claim. */
const SIGNATURES: Array<[string, string, number[]]> = [
  ["image/png", "png", [0x89, 0x50, 0x4e, 0x47]],
  ["image/jpeg", "jpg", [0xff, 0xd8, 0xff]],
  ["application/pdf", "pdf", [0x25, 0x50, 0x44, 0x46]],
];

export function sniffFileType(bytes: Uint8Array): { mime: string; ext: string } | null {
  for (const [mime, ext, sig] of SIGNATURES) if (sig.every((b, i) => bytes[i] === b)) return { mime, ext };
  return null;
}
