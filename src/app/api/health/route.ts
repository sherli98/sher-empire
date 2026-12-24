import { guard, json } from "@/lib/security/guard";
export const GET = guard({ name: "health" }, async (_req, { db }) => { await db.query("SELECT 1"); return json({ ok: true }); });
