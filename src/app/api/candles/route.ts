import { fetchCandles } from "@/lib/market/feeds";
import { guard, json } from "@/lib/security/guard";
import { SYMBOL_MAP } from "@/lib/symbols";
import type { Candle } from "@/lib/types";

const cache = new Map<string, { until: number; data: Promise<Candle[]> }>();
export const GET = guard({ name: "candles", limit: 60 }, async (req) => {
  const spec = SYMBOL_MAP.get(req.nextUrl.searchParams.get("symbol") ?? "");
  if (!spec) return json({ error: "Unknown symbol." }, 400);
  let hit = cache.get(spec.symbol);
  if (!hit || hit.until < Date.now()) {
    hit = { until: Date.now() + 20_000, data: fetchCandles(spec, "5m", 300) };
    cache.set(spec.symbol, hit);
    hit.data.catch(() => cache.delete(spec.symbol));
  }
  try { return json({ candles: (await hit.data).slice(-90) }); }
  catch { return json({ error: `No price data for ${spec.symbol} right now.` }, 502); }
});
