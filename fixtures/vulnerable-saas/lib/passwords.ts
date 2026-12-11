import { createHash } from "node:crypto";

// SEC-25: a password run through a fast, unsalted SHA-256 — crackable at billions/sec once the table leaks.
export const hashPassword = (password: string) => createHash("sha256").update(password).digest("hex");
