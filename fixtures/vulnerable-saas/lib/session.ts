import { cookies } from "next/headers";
import { prisma } from "@/lib/db";

export async function getSession() {
  const sid = (await cookies()).get("session")?.value;
  if (!sid) return null;
  return prisma.user.findFirst({ where: { sessionId: sid } });
}
