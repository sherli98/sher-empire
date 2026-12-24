import { adx, aggregate, atr, atrSeries, bollinger, clamp, ema, last, macdHistogram, mean, rsi } from "../indicators";
import { spreadBps } from "../market/feeds";
import type { AgentVote, Candle, Direction, Funding, OrderBook } from "../types";
import { ANALYSTS } from "./roster";

export interface CouncilInput {
  /** Closed 5-minute candles, oldest first. */
  candles5: Candle[];
  book?: OrderBook;
  funding?: Funding;
  /** Hours to the next macro release, if one is near. */
  hoursToEvent?: number;
  weights: Record<string, number>;
}

export interface CouncilResult {
  votes: AgentVote[];
  consensus: number;
  direction: Direction;
  conviction: number;
  tradersFor: number;
  regime: "trending up" | "trending down" | "ranging";
  atr15m: number;
}

type Read = [score: number, reasoning: string];
export const MIN_CANDLES = 150;
const VOTE_THRESHOLD = 0.15;
const toDirection = (score: number, threshold: number): Direction => (score >= threshold ? "long" : score <= -threshold ? "short" : "flat");
const pct = (x: number, digits = 2) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(digits)}%`;

export function runCouncil(input: CouncilInput): CouncilResult {
  const c5 = input.candles5;
  const c15 = aggregate(c5, 15);
  const c60 = aggregate(c5, 60);
  const close5 = c5.map((c) => c.c), close15 = c15.map((c) => c.c), close60 = c60.map((c) => c.c);
  const price = last(close5);
  const atr15 = atr(c15), atr5 = atr(c5);
  const strength = adx(c15);
  const e60 = ema(close60, 12);
  const hourlySlope = e60.length > 3 ? (last(e60) - e60[e60.length - 4]) / (atr(c60) || price) : 0;
  const trending = strength.adx >= 22;
  const regime = trending ? (strength.plus >= strength.minus ? "trending up" : "trending down") : "ranging";

  const trend = (): Read => {
    const f = last(ema(close15, 9)), m = last(ema(close15, 21)), s = last(ema(close15, 50));
    const spread = clamp((f - m) / (atr15 || 1), -1, 1);
    const stacked = f > m && m > s ? 0.35 : f < m && m < s ? -0.35 : 0;
    return [spread * 0.65 + stacked, stacked > 0 ? "EMAs 9, 21 and 50 are stacked upward" : stacked < 0 ? "EMAs 9, 21 and 50 are stacked downward" : "EMAs are tangled, no clean trend"];
  };
  const momentum = (): Read => {
    const r = rsi(close5), h = macdHistogram(close5), now = last(h), before = h[h.length - 4] ?? now;
    const building = Math.abs(now) > Math.abs(before) && Math.sign(now) === Math.sign(before);
    return [clamp((r - 50) / 25, -1, 1) * 0.6 + clamp(now / (atr5 * 0.25 || 1), -1, 1) * (building ? 0.4 : 0.15), `RSI ${r.toFixed(0)}, MACD ${now >= 0 ? "positive" : "negative"} and ${building ? "building" : "fading"}`];
  };
  const volatility = (): Read => {
    const series = atrSeries(c5);
    const ratio = last(series) / (mean(series.slice(-60)) || 1);
    const move = (price - close5[close5.length - 7]) / (atr5 || 1);
    if (ratio < 0.8) return [0, `ATR is ${ratio.toFixed(2)}x normal, volatility is compressed`];
    return [clamp(move / 3, -1, 1) * clamp(ratio - 0.4, 0, 1), `ATR is ${ratio.toFixed(2)}x normal, last 30 minutes moved ${move.toFixed(1)} ATR`];
  };
  const structure = (): Read => {
    const w = c5.slice(-49, -1), a = w.slice(0, 24), b = w.slice(24);
    const hi = (x: Candle[]) => Math.max(...x.map((c) => c.h)), lo = (x: Candle[]) => Math.min(...x.map((c) => c.l));
    if (price > hi(w)) return [0.9, "Broke above the 4-hour range"];
    if (price < lo(w)) return [-0.9, "Broke below the 4-hour range"];
    const up = hi(b) > hi(a) && lo(b) > lo(a), down = hi(b) < hi(a) && lo(b) < lo(a);
    if (up) return [0.5, "Higher highs and higher lows"];
    if (down) return [-0.5, "Lower highs and lower lows"];
    return [0, "Inside the 4-hour range, no break"];
  };
  const liquidity = (): Read => {
    if (input.book) {
      const near = (rows: [number, number][]) => rows.filter(([p]) => Math.abs(p / price - 1) < 0.002).reduce((s, [p, q]) => s + p * q, 0);
      const bid = near(input.book.bids), ask = near(input.book.asks);
      const imbalance = bid + ask > 0 ? (bid - ask) / (bid + ask) : 0;
      return [clamp(imbalance * 1.2, -1, 1), `Bids hold ${(50 + imbalance * 50).toFixed(0)}% of near depth, spread ${spreadBps(input.book).toFixed(2)} bps`];
    }
    const w = c5.slice(-24), total = w.reduce((s, c) => s + c.v, 0);
    if (total <= 0) return [0, "No order book or volume for this market"];
    const flow = w.reduce((s, c) => s + (c.h > c.l ? ((c.c - c.o) / (c.h - c.l)) * c.v : 0), 0) / total;
    return [clamp(flow * 1.6, -1, 1), `Two-hour volume flow is ${pct(flow, 0)}, no live order book`];
  };
  const macro = (): Read => {
    const base = clamp(hourlySlope / 1.5, -1, 1) * (trending ? 1 : 0.5);
    const near = input.hoursToEvent !== undefined && input.hoursToEvent < 4;
    return [base * (near ? 0.4 : 1), `${regime[0].toUpperCase()}${regime.slice(1)}, ADX ${strength.adx.toFixed(0)}${near ? `, macro release in ${input.hoursToEvent!.toFixed(1)}h` : ""}`];
  };
  const reversion = (): Read => {
    const { z } = bollinger(close15);
    if (trending || Math.abs(z) < 1.3) return [0, trending ? `Trend is too strong to fade, stretch ${z.toFixed(1)}σ` : `Price is ${z.toFixed(1)}σ from its mean, not stretched`];
    return [clamp(-z / 2.5, -1, 1), `Ranging and stretched ${z.toFixed(1)}σ, expects a pullback`];
  };
  const alignment = (): Read => {
    const side = (closes: number[], f: number, s: number) => Math.sign(last(ema(closes, f)) - last(ema(closes, s)));
    const parts = [side(close5, 9, 21), side(close15, 9, 21), side(close60, 5, 12)];
    const sum = parts.reduce((x, y) => x + y, 0);
    const names = ["5m", "15m", "1h"].map((n, i) => `${n} ${parts[i] > 0 ? "up" : parts[i] < 0 ? "down" : "flat"}`).join(", ");
    return [Math.abs(sum) === 3 ? Math.sign(sum) * 0.9 : sum * 0.2, names];
  };
  const sentiment = (): Read => {
    const r = rsi(close15);
    const crowd = r > 78 ? -0.5 : r < 22 ? 0.5 : 0;
    if (input.funding) {
      // Funding far from zero means one side is crowded and paying for it.
      const f = clamp(-input.funding.rate / 0.0005, -1, 1);
      return [clamp(f * 0.6 + crowd, -1, 1), `Funding ${pct(input.funding.rate, 4)}, ${Math.abs(f) > 0.4 ? (f < 0 ? "longs are crowded" : "shorts are crowded") : "positioning looks balanced"}`];
    }
    return [crowd, crowd < 0 ? "Buyers look exhausted" : crowd > 0 ? "Sellers look exhausted" : "No crowd extreme"];
  };

  const reads: Read[] = [trend(), momentum(), volatility(), structure(), liquidity(), macro(), reversion(), alignment(), sentiment()];
  const weightOf = (name: string) => clamp(input.weights[name] ?? 1, 0.5, 1.5);
  const votes: AgentVote[] = reads.map(([raw, reasoning], i) => {
    const score = clamp(Number.isFinite(raw) ? raw : 0, -1, 1);
    return { agent: ANALYSTS[i].name, role: "analyst", score, direction: toDirection(score, 0.1), weight: weightOf(ANALYSTS[i].name), reasoning };
  });

  /** Analysts with nothing to say count at 40% weight, so silence dilutes a signal without drowning it. */
  const blend = (emphasis: number[]) => {
    let num = 0, den = 0;
    votes.slice(0, 9).forEach((v, i) => {
      const w = v.weight * emphasis[i];
      num += v.score * w; den += w * (v.score === 0 ? 0.4 : 1);
    });
    return den ? num / den : 0;
  };
  //                    trend mom  vol  struct book macro revert align sentiment
  const leviScore = blend([1, 1, 0.6, 1, 1.3, 1.3, 1, 1.2, 1.2]);
  const mightScore = blend([2, 0.8, 0.6, 1.6, 0.6, 1.4, 0.2, 1.8, 0.3]);
  const vegetaScore = blend([0.8, 2, 1.6, 1.6, 1.3, 0.4, 0.4, 0.8, 0.4]);
  const trader = (agent: string, score: number, threshold: number, style: string): AgentVote => {
    const direction = toDirection(score, threshold);
    return {
      agent, role: "trader", score, direction, weight: weightOf(agent),
      reasoning: direction === "flat" ? `${style}: edge ${pct(Math.abs(score), 0)} is below the ${pct(threshold, 0)} it needs` : `${style}: ${direction} with ${pct(Math.abs(score), 0)} edge`,
    };
  };
  votes.push(
    trader("Levi", leviScore, 0.2, "Risk-first read"),
    trader("All Might", mightScore, VOTE_THRESHOLD, "Trend read"),
    trader("Vegeta", vegetaScore, VOTE_THRESHOLD, "Breakout read"),
  );

  const analystView = blend(new Array(9).fill(1));
  const traders = votes.slice(9);
  const traderWeight = traders.reduce((s, v) => s + v.weight, 0);
  const traderView = traders.reduce((s, v) => s + v.score * v.weight, 0) / traderWeight;
  const consensus = clamp(analystView * 0.6 + traderView * 0.4, -1, 1);

  const longs = traders.filter((v) => v.direction === "long").length;
  const shorts = traders.filter((v) => v.direction === "short").length;
  const direction: Direction = longs >= 2 ? "long" : shorts >= 2 ? "short" : toDirection(consensus, VOTE_THRESHOLD);
  return {
    votes, consensus, direction, regime, atr15m: atr15,
    tradersFor: direction === "long" ? longs : direction === "short" ? shorts : 0,
    conviction: clamp(50 + Math.abs(consensus) * 75, 0, 100),
  };
}
