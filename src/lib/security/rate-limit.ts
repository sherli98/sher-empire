interface Bucket { count: number; resetAt: number }
const buckets = new Map<string, Bucket>();

/** Fixed window, per server process. */
export function hit(key: string, limit: number, windowMs: number, nowMs = Date.now()): { ok: boolean; retryAfter: number } {
  if (buckets.size > 10_000) for (const [k, b] of buckets) if (b.resetAt <= nowMs) buckets.delete(k);
  const b = buckets.get(key);
  if (!b || b.resetAt <= nowMs) { buckets.set(key, { count: 1, resetAt: nowMs + windowMs }); return { ok: true, retryAfter: 0 }; }
  b.count++;
  return { ok: b.count <= limit, retryAfter: Math.ceil((b.resetAt - nowMs) / 1000) };
}
