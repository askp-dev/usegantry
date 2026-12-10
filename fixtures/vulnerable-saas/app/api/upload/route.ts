import { supabase } from "@/lib/supabase";
import { getSession } from "@/lib/session";

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return new Response("Unauthorized", { status: 401 });
  const form = await req.formData();
  const file = form.get("file") as File;
  const path = `avatars/${session.id}/${file.name}`;
  await supabase.storage.from("user-uploads").upload(path, file, { contentType: file.type, upsert: true });
  return Response.json({ path });
}
