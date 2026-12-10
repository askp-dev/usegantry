import { cookies } from "next/headers";
import { prisma } from "@/lib/db";

export async function POST(req: Request) {
  const { email, password } = await req.json();
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || user.password !== password) return new Response("Invalid login", { status: 401 });
  (await cookies()).set("session", user.sessionId);
  return Response.json({ ok: true });
}
