import type { Candle } from "./types";

export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
export const last = <T,>(a: T[]): T => a[a.length - 1];
export const mean = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

export function ema(values: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out: number[] = [];
  let prev = values[0] ?? 0;
  for (const v of values) { prev = v * k + prev * (1 - k); out.push(prev); }
  return out;
}

export function rsi(closes: number[], period = 14): number {
  if (closes.length <= period) return 50;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gain += d; else loss -= d;
  }
  gain /= period; loss /= period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
  }
  if (gain + loss === 0) return 50;
  return (100 * gain) / (gain + loss);
}

const trueRange = (c: Candle, prev: Candle) =>
  Math.max(c.h - c.l, Math.abs(c.h - prev.c), Math.abs(c.l - prev.c));

/** Wilder ATR series, starting at the second candle. */
export function atrSeries(candles: Candle[], period = 14): number[] {
  const out: number[] = [];
  let value = 0;
  for (let i = 1; i < candles.length; i++) {
    const tr = trueRange(candles[i], candles[i - 1]);
    value = i <= period ? (value * (i - 1) + tr) / i : (value * (period - 1) + tr) / period;
    out.push(value);
  }
  return out;
}
export const atr = (candles: Candle[], period = 14) => last(atrSeries(candles, period)) ?? 0;

export function macdHistogram(closes: number[]): number[] {
  const fast = ema(closes, 12), slow = ema(closes, 26);
  const line = fast.map((f, i) => f - slow[i]);
  const signal = ema(line, 9);
  return line.map((x, i) => x - signal[i]);
}

export function bollinger(closes: number[], period = 20) {
  const w = closes.slice(-period);
  const mid = mean(w);
  const sd = Math.sqrt(mean(w.map((x) => (x - mid) ** 2)));
  return { mid, sd, z: sd > 0 ? (last(closes) - mid) / sd : 0 };
}

export function adx(candles: Candle[], period = 14): { adx: number; plus: number; minus: number } {
  let tr = 0, p = 0, m = 0, dxAvg = 0, n = 0;
  for (let i = 1; i < candles.length; i++) {
    const up = candles[i].h - candles[i - 1].h;
    const down = candles[i - 1].l - candles[i].l;
    const k = (period - 1) / period;
    tr = tr * k + trueRange(candles[i], candles[i - 1]);
    p = p * k + (up > down && up > 0 ? up : 0);
    m = m * k + (down > up && down > 0 ? down : 0);
    if (i >= period && p + m > 0) {
      const dx = (100 * Math.abs(p - m)) / (p + m);
      n++;
      dxAvg = n <= period ? (dxAvg * (n - 1) + dx) / n : (dxAvg * (period - 1) + dx) / period;
    }
  }
  return { adx: dxAvg, plus: tr ? (100 * p) / tr : 0, minus: tr ? (100 * m) / tr : 0 };
}

export function aggregate(candles: Candle[], minutes: number): Candle[] {
  const size = minutes * 60_000;
  const out: Candle[] = [];
  for (const c of candles) {
    const t = Math.floor(c.t / size) * size;
    const cur = out[out.length - 1];
    if (cur && cur.t === t) {
      cur.h = Math.max(cur.h, c.h); cur.l = Math.min(cur.l, c.l); cur.c = c.c; cur.v += c.v;
    } else out.push({ ...c, t });
  }
  return out;
}
