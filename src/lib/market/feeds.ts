import type { Candle, Funding, OrderBook } from "../types";
import type { SymbolSpec } from "../symbols";

const okxBase = () => process.env.OKX_BASE_URL || "https://www.okx.com";
const yahooBases = () => (process.env.YAHOO_BASE_URL ? [process.env.YAHOO_BASE_URL] : ["https://query1.finance.yahoo.com", "https://query2.finance.yahoo.com"]);
/** True when prices come from a local test server and not the real feeds. */
export const isSimulatedFeed = () => [okxBase(), ...yahooBases()].some((u) => /\/\/(localhost|127\.0\.0\.1)/.test(u));

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
    headers: { "User-Agent": "Mozilla/5.0 (compatible; SherEmpire/1.0)", Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function okx<T>(path: string): Promise<T[]> {
  const body = (await getJson(`${okxBase()}${path}`)) as { code?: string; msg?: string; data?: T[] };
  if (body.code !== "0" || !Array.isArray(body.data)) throw new Error(`OKX: ${body.msg || "bad response"}`);
  return body.data;
}

const valid = (c: Candle) => [c.o, c.h, c.l, c.c].every((x) => Number.isFinite(x) && x > 0);

export type Interval = "1m" | "5m" | "15m";
export const INTERVAL_MS: Record<Interval, number> = { "1m": 60_000, "5m": 300_000, "15m": 900_000 };

async function okxCandles(id: string, bar: Interval, limit: number): Promise<Candle[]> {
  const out: Candle[] = [];
  let after = "";
  while (out.length < limit) {
    // The live endpoint serves recent bars, the history endpoint serves everything older.
    const endpoint = after ? "history-candles" : "candles";
    const rows = await okx<string[]>(`/api/v5/market/${endpoint}?instId=${id}&bar=${bar}&limit=${Math.min(300, limit)}${after ? `&after=${after}` : ""}`);
    if (!rows.length) break;
    for (const r of rows) out.push({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[6] });
    const oldest = rows[rows.length - 1][0];
    if (oldest === after) break;
    after = oldest;
  }
  return out.filter(valid).reverse().slice(-limit);
}

interface YahooChart {
  chart?: { error?: { description?: string } | null; result?: { timestamp?: number[]; indicators: { quote: Record<"open" | "high" | "low" | "close" | "volume", (number | null)[]>[] } }[] | null };
}

async function yahooCandles(id: string, interval: Interval, range: string): Promise<Candle[]> {
  let error: unknown;
  for (const base of yahooBases()) {
    try {
      const body = (await getJson(`${base}/v8/finance/chart/${encodeURIComponent(id)}?interval=${interval}&range=${range}&includePrePost=false`)) as YahooChart;
      const r = body.chart?.result?.[0];
      if (!r) throw new Error(`Yahoo: ${body.chart?.error?.description ?? "bad response"}`);
      const q = r.indicators.quote[0];
      const size = INTERVAL_MS[interval];
      const out: Candle[] = [];
      (r.timestamp ?? []).forEach((ts, i) => {
        const c = { t: Math.floor((ts * 1000) / size) * size, o: q.open?.[i], h: q.high?.[i], l: q.low?.[i], c: q.close?.[i], v: q.volume?.[i] ?? 0 };
        if (c.o == null || c.h == null || c.l == null || c.c == null || !valid(c as Candle)) return;
        // Yahoo ends the list with a live tick that can fall inside the previous bar.
        const prev = out[out.length - 1];
        if (prev && prev.t === c.t) { prev.h = Math.max(prev.h, c.h); prev.l = Math.min(prev.l, c.l); prev.c = c.c; prev.v += c.v; }
        else out.push(c as Candle);
      });
      return out;
    } catch (e) { error = e; }
  }
  throw error;
}

/** Oldest first. The last candle is usually still forming. */
export function fetchCandles(spec: SymbolSpec, interval: Interval, bars: number): Promise<Candle[]> {
  if (spec.source === "okx") return okxCandles(spec.feedId, interval, bars);
  const days = (bars * INTERVAL_MS[interval]) / 86_400_000;
  const range = interval === "1m" ? "1d" : days <= 5 ? "5d" : "1mo";
  return yahooCandles(spec.feedId, interval, range);
}

export async function fetchOrderBook(spec: SymbolSpec): Promise<OrderBook> {
  const [row] = await okx<{ bids: string[][]; asks: string[][] }>(`/api/v5/market/books?instId=${spec.feedId}&sz=200`);
  const side = (rows: string[][] = []) => rows.map((r): [number, number] => [+r[0], +r[1] * (spec.contractValue ?? 1)]);
  const book = { bids: side(row?.bids), asks: side(row?.asks) };
  if (!book.bids.length || !book.asks.length) throw new Error("OKX: empty order book");
  return book;
}

export async function fetchFunding(spec: SymbolSpec): Promise<Funding> {
  const [row] = await okx<{ fundingRate: string; fundingTime: string }>(`/api/v5/public/funding-rate?instId=${spec.feedId}`);
  const f = { rate: +row?.fundingRate, nextAtMs: +row?.fundingTime };
  if (!Number.isFinite(f.rate) || !Number.isFinite(f.nextAtMs)) throw new Error("OKX: bad funding rate");
  return f;
}

export const spreadBps = (b: OrderBook) => ((b.asks[0][0] - b.bids[0][0]) / ((b.asks[0][0] + b.bids[0][0]) / 2)) * 10_000;

/** Average price of a market order for `qty` base units, or null when the book is too thin. */
export function walkBook(levels: [number, number][], qty: number): number | null {
  let left = qty, cost = 0;
  for (const [price, size] of levels) {
    const take = Math.min(left, size);
    cost += take * price; left -= take;
    if (left <= qty * 1e-9) return cost / qty;
  }
  return null;
}

export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const n = i++; out[n] = await fn(items[n]); }
  }));
  return out;
}
