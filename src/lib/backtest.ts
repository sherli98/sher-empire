import { dirOf, equityOf, exitLedger, netSoFar, openLedger } from "./accounting";
import { MIN_CANDLES, runCouncil } from "./agents/council";
import type { EngineConfig } from "./config";
import { monitorConfig, slipped } from "./engine";
import { marketStatus } from "./market/hours";
import { tradeStats, type TradeStats } from "./metrics";
import { replayCandles } from "./position";
import { sizeFastScalpPosition } from "./risk";
import type { SymbolSpec } from "./symbols";
import type { Candle, Position } from "./types";

export interface BacktestResult {
  symbol: string; fromMs: number; toMs: number; bars: number; startEquity: number; endEquity: number; maxDrawdown: number; buyHoldPct: number;
  stats: TradeStats; reasons: Record<string, number>; equity: number[]; notes: string[];
}

const BAR = 300_000;

/** Same council, sizing, exits and ledger as live trading. Signals use closed candles and fill at the next open. */
export async function runBacktest(spec: SymbolSpec, candles: Candle[], cfg: EngineConfig, startEquity: number): Promise<BacktestResult> {
  if (candles.length < MIN_CANDLES + 50) throw new Error(`Only ${candles.length} candles available, not enough to test.`);
  const mon = monitorConfig(cfg, spec);
  let cash = startEquity, peak = startEquity, maxDrawdown = 0, pos: Position | null = null, coolUntil = 0, day = "", dayStart = startEquity, halted = false;
  const closed: { net: number; r: number; fees: number }[] = [];
  const reasons: Record<string, number> = {};
  const curve: number[] = [startEquity];

  for (let i = MIN_CANDLES; i < candles.length; i++) {
    if (i % 100 === 0) await new Promise((r) => setImmediate(r)); // keep the server responsive
    const bar = candles[i];
    const d = new Date(bar.t).toISOString().slice(0, 10);
    const before = equityOf(cash, pos ? [pos] : []);
    if (d !== day) { day = d; dayStart = before; halted = false; }

    if (!pos && !halted && bar.t >= coolUntil && 1 - before / peak < cfg.maxDrawdownHaltPct) {
      const status = marketStatus(spec.cls, bar.t);
      if (status.open && status.minutesToClose >= cfg.maxHoldMinutes) {
        const council = runCouncil({ candles5: candles.slice(Math.max(0, i - 600), i), weights: {} });
        if (council.direction !== "flat" && council.tradersFor >= 2 && council.conviction >= cfg.minConviction) {
          const side = council.direction, dir = dirOf(side);
          const entry = slipped(bar.o, side, "entry", spec.slippageBps);
          const sized = sizeFastScalpPosition(before, entry, entry - dir * council.atr15m * cfg.stopAtrMult, council.conviction, side, cfg,
            Math.min(before * cfg.maxPortfolioMarginPct, cash / (1 + cfg.maxLeverage * cfg.takerFeeRate)));
          if (sized.ok) {
            const { size } = sized, dist = Math.abs(entry - size.stopPrice);
            const o = openLedger({
              id: String(i), symbol: spec.symbol, side, qty: size.qty, initialQty: size.qty, entryPrice: entry, markPrice: bar.o, stopPrice: size.stopPrice, initialStop: size.stopPrice,
              tp1Price: entry + dir * dist * cfg.tp1R, tp2Price: entry + dir * dist * cfg.tp2R, bestPrice: entry, atr15m: council.atr15m, leverage: size.leverage,
              margin: size.margin, initialMargin: size.margin, riskUsd: size.riskUsd, partialTaken: false, conviction: council.conviction, regime: council.regime, votes: [],
              fundingRate: 0, nextFundingAtMs: null, openedAtMs: bar.t, lastCheckedAtMs: bar.t,
            }, cfg.takerFeeRate);
            cash += o.cashDelta; pos = o.position;
          }
        }
      }
    }

    if (pos) {
      const { position: walked, events } = replayCandles(pos, [bar], BAR, mon);
      let p: Position = pos;
      for (const e of events) {
        const full = e.kind === "close";
        const ex = exitLedger(p, full ? 1 : 0.5, slipped(e.price, p.side, "exit", spec.slippageBps), cfg.takerFeeRate, full ? e.reason : "take_profit_1");
        cash += ex.cashDelta; p = ex.position;
        if (full) {
          const net = netSoFar(p);
          closed.push({ net, r: net / p.riskUsd, fees: p.feesPaid });
          reasons[ex.reason] = (reasons[ex.reason] ?? 0) + 1;
          coolUntil = bar.t + BAR + cfg.cooldownMinutes * 60_000;
        }
      }
      pos = p.qty > 0 ? { ...p, stopPrice: walked.stopPrice, bestPrice: walked.bestPrice, partialTaken: walked.partialTaken, markPrice: walked.markPrice } : null;
    }
    const equity = equityOf(cash, pos ? [pos] : []);
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, 1 - equity / peak);
    if (1 - equity / dayStart >= cfg.dailyLossHaltPct) halted = true;
    curve.push(equity);
  }
  const step = Math.max(1, Math.ceil(curve.length / 120));
  const notes = ["Order book, funding and macro events are not part of the test."];
  if (pos) notes.push("One trade was still open at the end. It counts in equity, not in the trade stats.");
  return {
    symbol: spec.symbol, fromMs: candles[MIN_CANDLES].t, toMs: candles[candles.length - 1].t, bars: candles.length - MIN_CANDLES, startEquity,
    endEquity: curve[curve.length - 1], maxDrawdown, buyHoldPct: candles[candles.length - 1].c / candles[MIN_CANDLES].o - 1,
    stats: tradeStats(closed), reasons, equity: curve.filter((_, i) => (curve.length - 1 - i) % step === 0), notes,
  };
}
