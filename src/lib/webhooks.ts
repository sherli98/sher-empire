import { createHmac, randomUUID } from "node:crypto";
import type { Db, Queryable } from "./db/client";

/** Queued in the same transaction as the event itself, so an alert is never sent for a rolled-back trade. */
export async function enqueueWebhook(q: Queryable, event: string, dedupeKey: string, data: object, now = new Date()) {
  if (!process.env.ALERT_WEBHOOK_URL) return;
  const id = randomUUID();
  await q.query(
    "INSERT INTO webhook_outbox (id, dedupe_key, event, payload) VALUES ($1,$2,$3,$4) ON CONFLICT (dedupe_key) DO NOTHING",
    [id, dedupeKey, event, JSON.stringify({ id, event, createdAt: now.toISOString(), paper: true, data })],
  );
}

/** Receiver check: HMAC-SHA256(secret, `${t}.${rawBody}`) equals v1, and t is recent. */
export const signWebhook = (secret: string, timestamp: number, body: string) =>
  `t=${timestamp},v1=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;

export function webhookStatus(): { configured: boolean; problem: string | null } {
  const { ALERT_WEBHOOK_URL: url, ALERT_WEBHOOK_SECRET: secret } = process.env;
  if (!url) return { configured: false, problem: null };
  if (!URL.canParse(url) || !(new URL(url).protocol === "https:" || /^http:\/\/(localhost|127\.0\.0\.1)/.test(url))) return { configured: false, problem: "ALERT_WEBHOOK_URL must be an https address." };
  if (!secret || secret.length < 16) return { configured: false, problem: "ALERT_WEBHOOK_SECRET must be at least 16 characters." };
  return { configured: true, problem: null };
}

const MAX_ATTEMPTS = 8;
export async function deliverWebhooks(db: Db) {
  if (!webhookStatus().configured) return;
  // Claiming moves next_attempt_at forward, so a second server does not send the same row.
  const rows = await db.query(
    `UPDATE webhook_outbox SET attempts = attempts + 1, next_attempt_at = now() + interval '1 minute' * power(2, attempts)
     WHERE id IN (SELECT id FROM webhook_outbox WHERE delivered_at IS NULL AND attempts < $1 AND next_attempt_at <= now()
                  ORDER BY next_attempt_at LIMIT 10 FOR UPDATE SKIP LOCKED)
     RETURNING id, event, payload`, [MAX_ATTEMPTS]);
  await Promise.all(rows.map(async (r) => {
    try {
      const body = JSON.stringify(r.payload);
      const res = await fetch(process.env.ALERT_WEBHOOK_URL!, {
        method: "POST", body, redirect: "error", signal: AbortSignal.timeout(8_000),
        headers: { "Content-Type": "application/json", "X-Sher-Event": r.event, "X-Sher-Delivery": r.id, "X-Sher-Signature": signWebhook(process.env.ALERT_WEBHOOK_SECRET!, Math.floor(Date.now() / 1000), body) },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await db.query("UPDATE webhook_outbox SET delivered_at = now(), last_error = NULL WHERE id = $1", [r.id]);
    } catch (e) {
      await db.query("UPDATE webhook_outbox SET last_error = $2 WHERE id = $1", [r.id, (e as Error).message.slice(0, 200)]);
    }
  }));
}
