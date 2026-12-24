import type { Candle, CloseReason, Position } from "./types";

export interface MonitorConfig {
  maxHoldMinutes: number;
  takerFeeRate: number;
  trailAtrMult: number;
  /** Expected one-way exit slippage as a fraction of price. */
  slippage: number;
}

export type Decision =
  | { action: "partial_close_50"; newStopPrice: number; bestPrice: number; triggerPrice: number }
  | { action: "close_all"; reason: CloseReason; triggerPrice: number; stopPrice: number; bestPrice: number }
  | { action: "hold"; newStopPrice: number; bestPrice: number; unrealizedPnl: number };

/** Entry price shifted by both taker fees and exit slippage, so a runner stopped here nets zero, not a small loss. */
export function breakevenPrice(pos: Position, cfg: Pick<MonitorConfig, "takerFeeRate" | "slippage">) {
  const f = cfg.takerFeeRate, s = cfg.slippage;
  return pos.side === "long"
    ? (pos.entryPrice * (1 + f)) / ((1 - f) * (1 - s))
    : (pos.entryPrice * (1 - f)) / ((1 + f) * (1 + s));
}

/** One price tick against one open position. Pure: the caller applies what it returns. */
export function evaluateOpenPosition(pos: Position, markPrice: number, nowMs: number, cfg: MonitorConfig): Decision {
  const long = pos.side === "long";
  const dir = long ? 1 : -1;
  const reached = (level: number) => (long ? markPrice >= level : markPrice <= level);
  const fellTo = (level: number) => (long ? markPrice <= level : markPrice >= level);

  let stopPrice = pos.stopPrice;
  let bestPrice = pos.bestPrice;

  // Stop already in force wins over anything this tick could improve.
  if (fellTo(stopPrice)) {
    return { action: "close_all", reason: pos.partialTaken ? "trailing_stop" : "stop_loss", triggerPrice: stopPrice, stopPrice, bestPrice };
  }

  // Step A: bank half at TP1, move the stop to breakeven, arm the trail.
  if (!pos.partialTaken && reached(pos.tp1Price)) {
    return {
      action: "partial_close_50",
      newStopPrice: breakevenPrice(pos, cfg),
      bestPrice: markPrice,
      triggerPrice: pos.tp1Price,
    };
  }
  if (reached(pos.tp2Price)) {
    return { action: "close_all", reason: "take_profit_2", triggerPrice: pos.tp2Price, stopPrice, bestPrice };
  }

  // Step B: ratchet the trail. The new stop is returned on "hold" so it is saved between scans.
  if (pos.partialTaken) {
    bestPrice = long ? Math.max(bestPrice, markPrice) : Math.min(bestPrice, markPrice);
    const trail = bestPrice - dir * pos.atr15m * cfg.trailAtrMult;
    stopPrice = long ? Math.max(stopPrice, trail) : Math.min(stopPrice, trail);
    if (fellTo(stopPrice)) {
      return { action: "close_all", reason: "trailing_stop", triggerPrice: stopPrice, stopPrice, bestPrice };
    }
  }

  // Step C: hard 60-minute limit.
  if (nowMs - pos.openedAtMs >= cfg.maxHoldMinutes * 60_000) {
    return { action: "close_all", reason: "time_exit", triggerPrice: markPrice, stopPrice, bestPrice };
  }
  return { action: "hold", newStopPrice: stopPrice, bestPrice, unrealizedPnl: dir * (markPrice - pos.entryPrice) * pos.qty };
}

export type PositionEvent =
  | { kind: "partial"; price: number; atMs: number; newStopPrice: number; bestPrice: number }
  | { kind: "close"; price: number; atMs: number; reason: CloseReason };

/**
 * Walks candles since the last check, so a stop or target touched between two
 * scans is honoured at its own price. Inside a candle the adverse extreme is
 * assumed to come first, which is the pessimistic order.
 */
export function replayCandles(pos: Position, candles: Candle[], barMs: number, cfg: MonitorConfig): { position: Position; events: PositionEvent[] } {
  const p: Position = { ...pos };
  const events: PositionEvent[] = [];
  for (const bar of candles) {
    const long = p.side === "long";
    const path = long ? [bar.o, bar.l, bar.h, bar.c] : [bar.o, bar.h, bar.l, bar.c];
    for (let i = 0; i < path.length; i++) {
      const price = path[i];
      const atMs = i === path.length - 1 ? bar.t + barMs : bar.t;
      for (;;) {
        const d = evaluateOpenPosition(p, price, atMs, cfg);
        if (d.action === "hold") { p.stopPrice = d.newStopPrice; p.bestPrice = d.bestPrice; p.markPrice = price; break; }
        // A candle that opens past the stop fills at the open, not at the stop.
        const isStop = d.action === "close_all" && (d.reason === "stop_loss" || d.reason === "trailing_stop");
        const fill = isStop && i === 0 ? price : d.triggerPrice;
        if (d.action === "partial_close_50") {
          events.push({ kind: "partial", price: fill, atMs, newStopPrice: d.newStopPrice, bestPrice: d.bestPrice });
          p.partialTaken = true; p.stopPrice = d.newStopPrice; p.bestPrice = d.bestPrice;
          continue;
        }
        events.push({ kind: "close", price: fill, atMs, reason: d.reason });
        p.markPrice = fill;
        return { position: p, events };
      }
    }
  }
  return { position: p, events };
}
