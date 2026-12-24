import type { Side } from "./types";

export interface FastScalpConfig {
  minLeverage: number;
  maxLeverage: number;
  riskPct: number;
  minMarginUsd: number;
  maxHoldMinutes: number;
  takerFeeRate: number;
}

/** Maintenance margin assumed when estimating the isolated-margin liquidation distance. */
export const MAINTENANCE_RATE = 0.005;
/** The stop must sit inside this share of the distance to liquidation. */
const LIQUIDATION_BUFFER = 0.8;

export interface SizedPosition {
  leverage: number;
  margin: number;
  notional: number;
  qty: number;
  /** Price risk at the stop for the size actually taken. */
  riskUsd: number;
  effectiveStopPct: number;
  stopPrice: number;
  /** True when the portfolio margin limit made the trade smaller than riskPct allows. */
  capped: boolean;
}
export type SizeResult = { ok: true; size: SizedPosition } | { ok: false; reason: string };

export const maxStopPct = (leverage: number) => (1 / leverage - MAINTENANCE_RATE) * LIQUIDATION_BUFFER;

export function sizeFastScalpPosition(
  equity: number,
  entryPrice: number,
  rawStopPrice: number,
  conviction: number,
  side: Side,
  cfg: FastScalpConfig,
  /** Margin still allowed by the portfolio cap and free cash. */
  availableMargin: number,
): SizeResult {
  const plannedRisk = equity * cfg.riskPct;
  let leverage = Math.min(
    cfg.maxLeverage,
    Math.max(
      cfg.minLeverage,
      Math.round(cfg.minLeverage + ((conviction - 60) / 40) * (cfg.maxLeverage - cfg.minLeverage)),
    ),
  );

  // Round-trip taker fees stay at or under 20% of planned risk: widen the stop if needed.
  const minStopPct = (cfg.takerFeeRate * 2) / 0.2;
  const rawPct = Math.abs(entryPrice - rawStopPrice) / entryPrice;
  const effectiveStopPct = Math.max(rawPct, minStopPct);

  // A stop past the liquidation price would never fill, so step leverage down until it fits.
  while (leverage > cfg.minLeverage && effectiveStopPct > maxStopPct(leverage)) leverage--;
  if (!(effectiveStopPct <= maxStopPct(leverage))) {
    return { ok: false, reason: `Stop ${(effectiveStopPct * 100).toFixed(2)}% is too close to liquidation at ${leverage}x` };
  }

  const wantedMargin = plannedRisk / effectiveStopPct / leverage;
  if (wantedMargin < cfg.minMarginUsd) {
    return { ok: false, reason: `$${cfg.minMarginUsd} minimum margin would exceed the risk limit` };
  }
  const margin = Math.min(wantedMargin, availableMargin);
  if (!(margin >= cfg.minMarginUsd)) {
    return { ok: false, reason: `Only $${Math.max(0, availableMargin).toFixed(0)} margin left under the portfolio cap` };
  }
  const notional = margin * leverage;
  const qty = notional / entryPrice;
  if (!Number.isFinite(qty) || qty <= 0) return { ok: false, reason: "Invalid price or size" };

  return {
    ok: true,
    size: {
      leverage, margin, notional, qty, effectiveStopPct,
      riskUsd: notional * effectiveStopPct,
      stopPrice: entryPrice * (side === "long" ? 1 - effectiveStopPct : 1 + effectiveStopPct),
      capped: margin < wantedMargin,
    },
  };
}
