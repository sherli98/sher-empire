import type { CloseReason, Position, Side } from "./types";

/**
 * Ledger rules. Every cash movement in the system goes through this file.
 *
 *   open:   cash -= margin + entryFee
 *   exit:   cash += releasedMargin + grossPnl - exitFee
 *   funding: cash -= payment (negative payment means received)
 *
 * so at all times:  cash + sum(open margin) = start + sum(net of closed) + sum(net so far of open)
 */
export const round8 = (x: number) => Math.round(x * 1e8) / 1e8;

export const dirOf = (side: Side) => (side === "long" ? 1 : -1);
export const unrealized = (p: Position, mark = p.markPrice) => dirOf(p.side) * (mark - p.entryPrice) * p.qty;
/** Net result booked so far. Entry fee is in feesPaid from the moment of opening, once. */
export const netSoFar = (p: Position) => round8(p.grossPnl - p.feesPaid - p.fundingPaid);

export interface ExitResult {
  position: Position;
  cashDelta: number;
  qty: number;
  fee: number;
  /** Gross minus this exit's fee. */
  legNet: number;
  reason: CloseReason | "take_profit_1";
}

export function openLedger(p: Omit<Position, "feesPaid" | "grossPnl" | "fundingPaid">, feeRate: number) {
  const entryFee = round8(p.entryPrice * p.qty * feeRate);
  const position: Position = { ...p, margin: round8(p.margin), initialMargin: round8(p.margin), feesPaid: entryFee, grossPnl: 0, fundingPaid: 0 };
  return { position, entryFee, cashDelta: round8(-position.margin - entryFee) };
}

/** Closes `fraction` of what is currently open. */
export function exitLedger(p: Position, fraction: number, price: number, feeRate: number, reason: ExitResult["reason"]): ExitResult {
  const full = fraction >= 1;
  const qty = full ? p.qty : p.qty * fraction;
  const released = full ? p.margin : round8(p.margin * fraction);
  const rawFee = round8(price * qty * feeRate);
  let gross = round8(dirOf(p.side) * (price - p.entryPrice) * qty);
  let fee = rawFee;
  // Isolated margin: a gap can take the posted margin, never more.
  if (gross - fee < -released) {
    fee = Math.min(rawFee, released);
    gross = round8(fee - released);
    if (full) reason = "liquidated";
  }
  const position: Position = {
    ...p,
    qty: full ? 0 : p.qty - qty,
    margin: full ? 0 : round8(p.margin - released),
    grossPnl: round8(p.grossPnl + gross),
    feesPaid: round8(p.feesPaid + fee),
    markPrice: price,
  };
  return { position, qty, fee, reason, legNet: round8(gross - fee), cashDelta: round8(released + gross - fee) };
}

export function fundingLedger(p: Position, mark: number, rate: number) {
  const payment = round8(dirOf(p.side) * p.qty * mark * rate);
  return { position: { ...p, fundingPaid: round8(p.fundingPaid + payment) }, cashDelta: -payment };
}

export function equityOf(cash: number, open: Position[]) {
  return cash + open.reduce((s, p) => s + p.margin + unrealized(p), 0);
}

export function reconcile(startingBalance: number, cash: number, open: Position[], closedNet: number) {
  const expected = startingBalance + closedNet + open.reduce((s, p) => s + netSoFar(p), 0);
  const actual = cash + open.reduce((s, p) => s + p.margin, 0);
  return { expected, actual, diff: actual - expected, ok: Math.abs(actual - expected) < 0.01 };
}
