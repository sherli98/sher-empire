import { runScan } from "@/lib/engine";
import { guard, json } from "@/lib/security/guard";
export const maxDuration = 60;
export const POST = guard({ name: "scan", owner: true, limit: 6 }, async (_req, { db }) => {
  const r = await runScan(db, "manual");
  return json(r.status === "failed" ? { error: r.message } : r, r.status === "failed" ? 502 : 200);
});
