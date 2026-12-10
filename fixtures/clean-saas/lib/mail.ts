import { redis } from "@/lib/cache";

/** The mail worker sends the reset link from here; the entry expires with the token. */
export async function queueResetEmail(userId: string, email: string, token: string) {
  await redis.set(`user:${userId}:reset-mail`, JSON.stringify({ email, token }), { ex: 1800 });
}
