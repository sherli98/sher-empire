import { createHash, randomBytes } from "node:crypto";
import type { Queryable } from "../db/client";

const TTL_MS = 60_000;
const hash = (t: string) => createHash("sha256").update(t).digest("hex");

/** Step one stores exactly what was shown. Step two can only run that, once, within a minute. */
export async function prepare(q: Queryable, action: string, payload: object, nowMs = Date.now()) {
  const token = randomBytes(24).toString("base64url");
  await q.query("INSERT INTO confirmations (token_hash, action, payload, expires_at) VALUES ($1,$2,$3,$4)", [hash(token), action, JSON.stringify(payload), new Date(nowMs + TTL_MS).toISOString()]);
  return { token, expiresInSeconds: TTL_MS / 1000 };
}
export async function redeem(q: Queryable, token: string, nowMs = Date.now()): Promise<{ action: string; payload: any } | null> {
  const [row] = await q.query("DELETE FROM confirmations WHERE token_hash = $1 AND expires_at > $2 RETURNING action, payload", [hash(token), new Date(nowMs).toISOString()]);
  return row ? { action: row.action, payload: row.payload } : null;
}
