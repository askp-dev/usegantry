import { timingSafeEqual } from "node:crypto";

export const validSignature = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);
