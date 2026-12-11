import { createCipheriv } from "node:crypto";

// SEC-28: ECB mode leaks repeated plaintext blocks.
export const encrypt = (key: Buffer, data: string) => {
  const cipher = createCipheriv("aes-256-ecb", key, null);
  return cipher.update(data, "utf8", "hex") + cipher.final("hex");
};
