import { createCipheriv, randomBytes } from "node:crypto";

export const encrypt = (key: Buffer, data: string) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const out = cipher.update(data, "utf8", "hex") + cipher.final("hex");
  return { iv: iv.toString("hex"), tag: cipher.getAuthTag().toString("hex"), out };
};
