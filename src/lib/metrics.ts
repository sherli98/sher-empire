import type { EngineConfig } from "./config";

export interface TradeStats { trades: number; winRate: number; expectancy: number; avgR: number; profitFactor: number | null; netPnl: number; fees: number }

export function tradeStats(rows: { net: number; r: number; fees: number }[]): TradeStats {
  const n = rows.length;
  const wins = rows.filter((t) => t.net > 0), losses = rows.filter((t) => t.net < 0);
  const gain = wins.reduce((s, t) => s + t.net, 0), loss = -losses.reduce((s, t) => s + t.net, 0);
  const net = gain - loss;
  return {
    trades: n, winRate: n ? wins.length / n : 0, expectancy: n ? net / n : 0, avgR: n ? rows.reduce((s, t) => s + t.r, 0) / n : 0,
    // null means there are no losing trades yet, so the ratio is undefined.
    profitFactor: loss > 0 ? gain / loss : n ? null : 0, netPnl: net, fees: rows.reduce((s, t) => s + t.fees, 0),
  };
}

export interface GateCheck { label: string; value: string; pass: boolean }
export const GATE_MAX_DRAWDOWN = 0.2;

/** Real-money gate. It reports readiness only: this codebase has no live-order or wallet code to unlock. */
export function realMoneyGate(stats: TradeStats, maxDrawdown: number, haltDays: number, approvedAt: unknown) {
  const pf = stats.profitFactor;
  const checks: GateCheck[] = [
    { label: "At least 50 closed paper trades", value: `${stats.trades} / 50`, pass: stats.trades >= 50 },
    { label: "Positive expectancy after costs", value: `${stats.expectancy < 0 ? "-" : ""}$${Math.abs(stats.expectancy).toFixed(2)} per trade`, pass: stats.trades > 0 && stats.expectancy > 0 },
    { label: "Profit factor above 1.3", value: pf === null ? "No losses yet" : pf.toFixed(2), pass: pf === null ? stats.trades > 0 : pf > 1.3 },
    { label: "Max drawdown under 20%", value: `${(maxDrawdown * 100).toFixed(1)}%`, pass: maxDrawdown < GATE_MAX_DRAWDOWN },
    { label: "Daily loss halt never hit", value: haltDays ? `Hit on ${haltDays} day${haltDays > 1 ? "s" : ""}` : "Never hit", pass: haltDays === 0 },
  ];
  const criteriaMet = checks.every((c) => c.pass);
  return { checks, criteriaMet, approved: criteriaMet && !!approvedAt };
}

const TYPICAL_SLIPPAGE = 0.0003;
/** Share of equity lost at a full stop once fees and slippage are added to the price risk. */
export const worstCaseLossPct = (c: EngineConfig) => {
  const stop = (c.takerFeeRate * 2) / 0.2;
  return c.riskPct * (1 + (c.takerFeeRate * 2 + TYPICAL_SLIPPAGE) / stop);
};
