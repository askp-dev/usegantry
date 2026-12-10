import { requireUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { sniffFileType } from "@/lib/upload";

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export async function POST(req: Request) {
  const user = await requireUser();
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return new Response("Missing file", { status: 400 });
  if (file.size > MAX_UPLOAD_BYTES) return new Response("Payload Too Large", { status: 413 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffFileType(bytes);
  if (!type) return new Response("Unsupported file type", { status: 415 });
  const key = `${user.id}/${crypto.randomUUID()}.${type.ext}`;
  await supabase.storage.from("user-uploads").upload(key, bytes, { contentType: type.mime });
  return Response.json({ key });
}
