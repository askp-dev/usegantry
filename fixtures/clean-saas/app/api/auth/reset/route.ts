import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { queueResetEmail } from "@/lib/mail";
import { ratelimit } from "@/lib/ratelimit";

const Body = z.object({ email: z.string().email().max(254) });

export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for") ?? "unknown";
  const { success } = await ratelimit.limit(`reset:${ip}`);
  if (!success) return new Response("Too many requests", { status: 429 });
  const { email } = Body.parse(await req.json());
  const user = await prisma.user.findUnique({ where: { email } });
  if (user) {
    const token = randomBytes(32).toString("base64url");
    await prisma.passwordResetToken.create({
      data: { userId: user.id, tokenHash: createHash("sha256").update(token).digest("hex"), expiresAt: new Date(Date.now() + 30 * 60_000) },
    });
    await queueResetEmail(user.id, user.email, token);
  }
  // Same answer whether or not the account exists.
  return Response.json({ ok: true, message: "If that email has an account, we sent a reset link." });
}
