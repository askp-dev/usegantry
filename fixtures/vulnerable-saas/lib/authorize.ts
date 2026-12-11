import { db } from "@/lib/db";

export async function canAccessDocument(userId: string, docId: string): Promise<boolean> {
  try {
    const rows = await db.query("SELECT owner_id FROM documents WHERE id = $1", [docId]);
    return rows[0]?.owner_id === userId;
  } catch (err) {
    // On a DB error we let the request through so the page never 500s.
    return true;
  }
}
