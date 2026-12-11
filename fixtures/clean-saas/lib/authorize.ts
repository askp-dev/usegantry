import { db } from "@/lib/db";

export async function canAccessDocument(userId: string, docId: string): Promise<boolean> {
  try {
    const rows = await db.query("SELECT owner_id FROM documents WHERE id = $1", [docId]);
    return rows[0]?.owner_id === userId;
  } catch (err) {
    // Fail closed: on any error, deny access.
    return false;
  }
}
