import { supabase } from "@/lib/supabase";

export async function GET() {
  const { data } = await supabase.from("documents").select("id, title, body, owner_id").limit(50);
  return Response.json(data);
}
