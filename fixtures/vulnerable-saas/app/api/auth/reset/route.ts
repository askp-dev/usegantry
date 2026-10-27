import { prisma } from "@/lib/db";
import { Resend } from "resend";

const resend = new Resend(process.env.RESEND_API_KEY);

export async function POST(req: Request) {
  const { email } = await req.json();
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) return Response.json({ error: "No account with that email" }, { status: 404 });
  const token = Math.random().toString(36).slice(2);
  await prisma.user.update({ where: { id: user.id }, data: { resetToken: token } });
  await resend.emails.send({ from: "noreply@vibe.example", to: email, subject: "Reset", text: `https://vibe.example/reset?token=${token}` });
  return Response.json({ ok: true });
}
