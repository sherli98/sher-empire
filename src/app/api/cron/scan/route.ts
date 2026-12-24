import { createHash, timingSafeEqual } from "node:crypto";
import { runScan } from "@/lib/engine";
import { audit } from "@/lib/security/audit";
import { guard, json } from "@/lib/security/guard";

export const maxDuration = 60;
const digest = (s: string) => createHash("sha256").update(s).digest();
/** For an outside scheduler. Send "Authorization: Bearer <CRON_SECRET>". */
export const GET = guard({ name: "cron", limit: 10 }, async (req, { db, ip }) => {
  const secret = process.env.CRON_SECRET ?? "";
  const given = req.headers.get("authorization") ?? "";
  if (secret.length < 16 || !timingSafeEqual(digest(given), digest(`Bearer ${secret}`))) {
    await audit(db, "cron_rejected", "blocked", ip);
    return json({ error: "Not allowed." }, 401);
  }
  const r = await runScan(db, "schedule");
  return json(r, r.status === "failed" ? 502 : 200);
});
