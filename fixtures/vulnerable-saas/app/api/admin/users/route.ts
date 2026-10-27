import { getSession } from "@/lib/session";
import { prisma } from "@/lib/db";

export async function GET() {
  const session = await getSession();
  if (!session) return new Response("Unauthorized", { status: 401 });
  const users = await prisma.user.findMany({ take: 100 });
  return Response.json(users);
}

export async function PATCH(req: Request) {
  const session = await getSession();
  if (!session) return new Response("Unauthorized", { status: 401 });
  const { userId, role } = await req.json();
  const user = await prisma.user.update({ where: { id: userId }, data: { role } });
  return Response.json(user);
}
