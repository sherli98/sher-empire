// Local stand-in for OKX and Yahoo with the same response shapes. Prices are made up.
// Run: node tests/mock-market.mjs   then set OKX_BASE_URL and YAHOO_BASE_URL to http://localhost:4010
import http from "node:http";
const BASE = { "BTC-USDT-SWAP": 48400, "ETH-USDT-SWAP": 1900, "SOL-USDT-SWAP": 92, "XRP-USDT-SWAP": 1.12, "DOGE-USDT-SWAP": 0.081, "GC=F": 3646, "SI=F": 58.2, "CL=F": 61.4, SPY: 688, QQQ: 612, NVDA: 184, AAPL: 268, TSLA: 412, AMZN: 231, JPM: 302, XOM: 118, LLY: 905, "EURUSD=X": 1.162, "USDJPY=X": 154.3 };
const CT = { "BTC-USDT-SWAP": 0.01, "ETH-USDT-SWAP": 0.1, "SOL-USDT-SWAP": 1, "XRP-USDT-SWAP": 100, "DOGE-USDT-SWAP": 1000 };
const seed = (id) => [...id].reduce((s, c) => (s * 31 + c.charCodeAt(0)) >>> 0, 7);
const noise = (n) => { let x = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d); x = Math.imul(x ^ (x >>> 12), 0x297a2d39); return ((x ^ (x >>> 15)) >>> 0) / 2 ** 32 - 0.5; };
const lerp = (id, minute, span) => { const k = Math.floor(minute / span), f = (minute % span) / span, s = seed(id) + span * 977, e = f * f * (3 - 2 * f); return noise(s + k) * (1 - e) + noise(s + k + 1) * e; };
const at = (id, minute) => BASE[id] * (1 + 0.05 * lerp(id, minute, 900) + 0.022 * lerp(id, minute, 170) + 0.007 * lerp(id, minute, 37) + 0.0022 * lerp(id, minute, 5) + 0.0006 * noise(seed(id) + minute));
export function candle(id, t, minutes) {
  const m = Math.floor(t / 60000), p = Array.from({ length: minutes + 1 }, (_, i) => at(id, m + i));
  return { t, o: p[0], h: Math.max(...p), l: Math.min(...p), c: p[minutes], v: 50 + 400 * Math.abs(noise(seed(id) + m)) };
}
export function series(id, minutes, count, before = clock.now() + minutes * 60000) {
  const size = minutes * 60000, end = Math.floor((before - 1) / size) * size;
  return Array.from({ length: count }, (_, i) => candle(id, end - (count - 1 - i) * size, minutes));
}
export const clock = { now: () => Date.now() };
const MIN = { "1m": 1, "5m": 5, "15m": 15 };
export const handler = (req, res) => {
  const u = new URL(req.url, "http://x"), q = u.searchParams, send = (b) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(b)); };
  const id = q.get("instId");
  if (u.pathname.startsWith("/api/v5/market/") && u.pathname.endsWith("candles")) {
    const rows = series(id, MIN[q.get("bar")], +q.get("limit"), q.get("after") ? +q.get("after") : clock.now());
    return send({ code: "0", msg: "", data: rows.reverse().map((c) => [String(c.t), String(c.o), String(c.h), String(c.l), String(c.c), "0", String(c.v), "0", "1"]) });
  }
  if (u.pathname === "/api/v5/market/books") {
    const now = clock.now(), p = series(id, 5, 1, now)[0].c, lean = 1 + noise(Math.floor(now / 300000) + seed(id));
    const side = (dir, k) => Array.from({ length: 200 }, (_, i) => [String(p * (1 + dir * (0.000005 + i * 0.00001))), String((k * 40000) / p / CT[id]), "0", "1"]);
    return send({ code: "0", msg: "", data: [{ asks: side(1, 2 - lean), bids: side(-1, lean), ts: String(now) }] });
  }
  if (u.pathname === "/api/v5/public/funding-rate") return send({ code: "0", msg: "", data: [{ fundingRate: String(noise(seed(id)) * 0.0004), fundingTime: String(Math.ceil(clock.now() / 28800000) * 28800000) }] });
  if (u.pathname.startsWith("/v8/finance/chart/")) {
    const y = decodeURIComponent(u.pathname.split("/").pop()), m = MIN[q.get("interval")];
    const rows = series(y, m, { "1d": 390, "5d": 1000, "1mo": 4000 }[q.get("range")], clock.now());
    return send({ chart: { error: null, result: [{ timestamp: rows.map((c) => c.t / 1000), indicators: { quote: [{ open: rows.map((c) => c.o), high: rows.map((c) => c.h), low: rows.map((c) => c.l), close: rows.map((c) => c.c), volume: rows.map((c) => Math.round(c.v)) }] } }] } });
  }
  res.statusCode = 404; res.end("{}");
};
if (process.argv[1]?.endsWith("mock-market.mjs")) http.createServer(handler).listen(4010, () => console.log("mock market on http://localhost:4010"));
