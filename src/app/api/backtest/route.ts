import { randomUUID } from "node:crypto";
import { runBacktest } from "@/lib/backtest";
import { STARTING_BALANCE } from "@/lib/config";
import { fetchCandles } from "@/lib/market/feeds";
import { guard, json } from "@/lib/security/guard";
import { loadSettings } from "@/lib/settings";
import { SYMBOL_MAP } from "@/lib/symbols";

export const maxDuration = 60;
export const POST = guard({ name: "backtest", owner: true, limit: 6 }, async (_req, { db, body }) => {
  const spec = SYMBOL_MAP.get(body.symbol);
  if (!spec) return json({ error: "Pick a symbol from the list." }, 400);
  if (![3, 7, 14].includes(body.days)) return json({ error: "Days must be 3, 7 or 14." }, 400);
  let candles;
  // Yahoo's 14-day request uses its one-month range, so trim to the days asked for.
  try { candles = await fetchCandles(spec, "5m", body.days * 288 + 150); } catch { return json({ error: `No price history for ${spec.symbol} right now.` }, 502); }
  const now = Date.now();
  const from = now - body.days * 86_400_000;
  const start = candles.findIndex((c) => c.t >= from);
  candles = candles.slice(Math.max(0, start - 150)).filter((c) => c.t + 300_000 <= now);
  try {
    const { config } = await loadSettings(db);
    const result = await runBacktest(spec, candles, config, STARTING_BALANCE);
    await db.query("INSERT INTO backtests (id, symbol, days, result) VALUES ($1,$2,$3,$4)", [randomUUID(), spec.symbol, body.days, JSON.stringify(result)]);
    return json({ result });
  } catch (e) { return json({ error: (e as Error).message }, 422); }
});
