import type { Position } from "../types";
import type { Queryable, Row } from "./client";

const ms = (v: unknown) => (v == null ? null : new Date(v as string).getTime());

export const toPosition = (r: Row): Position => ({
  id: r.id, symbol: r.symbol, side: r.side, qty: r.qty, initialQty: r.initial_qty, entryPrice: r.entry_price,
  markPrice: r.mark_price, stopPrice: r.stop_price, initialStop: r.initial_stop, tp1Price: r.tp1_price, tp2Price: r.tp2_price,
  bestPrice: r.best_price, atr15m: r.atr15m, leverage: r.leverage, margin: r.margin, initialMargin: r.initial_margin,
  riskUsd: r.risk_usd, grossPnl: r.gross_pnl, feesPaid: r.fees_paid, fundingPaid: r.funding_paid, partialTaken: r.partial_taken,
  conviction: r.conviction, regime: r.regime, votes: r.votes, fundingRate: r.funding_rate, nextFundingAtMs: ms(r.next_funding_at),
  openedAtMs: ms(r.opened_at)!, lastCheckedAtMs: ms(r.last_checked_at)!,
});

export const loadOpenPositions = async (q: Queryable) =>
  (await q.query("SELECT * FROM positions WHERE status = 'open' ORDER BY opened_at")).map(toPosition);

const iso = (v: number | null) => (v == null ? null : new Date(v).toISOString());

export async function insertPosition(q: Queryable, p: Position) {
  await q.query(
    `INSERT INTO positions (id, symbol, side, qty, initial_qty, entry_price, mark_price, stop_price, initial_stop, tp1_price, tp2_price,
       best_price, atr15m, leverage, margin, initial_margin, risk_usd, gross_pnl, fees_paid, funding_paid, partial_taken, conviction, regime,
       votes, funding_rate, next_funding_at, opened_at, last_checked_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)`,
    [p.id, p.symbol, p.side, p.qty, p.initialQty, p.entryPrice, p.markPrice, p.stopPrice, p.initialStop, p.tp1Price, p.tp2Price,
      p.bestPrice, p.atr15m, p.leverage, p.margin, p.initialMargin, p.riskUsd, p.grossPnl, p.feesPaid, p.fundingPaid, p.partialTaken,
      p.conviction, p.regime, JSON.stringify(p.votes), p.fundingRate, iso(p.nextFundingAtMs), iso(p.openedAtMs), iso(p.lastCheckedAtMs)],
  );
}

export async function updatePosition(q: Queryable, p: Position, closed: boolean) {
  const rows = await q.query(
    `UPDATE positions SET qty=$2, mark_price=$3, stop_price=$4, best_price=$5, margin=$6, gross_pnl=$7, fees_paid=$8, funding_paid=$9,
       partial_taken=$10, funding_rate=$11, next_funding_at=$12, last_checked_at=$13, status=$14
     WHERE id=$1 AND status='open' RETURNING id`,
    [p.id, p.qty, p.markPrice, p.stopPrice, p.bestPrice, p.margin, p.grossPnl, p.feesPaid, p.fundingPaid, p.partialTaken,
      p.fundingRate, iso(p.nextFundingAtMs), iso(p.lastCheckedAtMs), closed ? "closed" : "open"],
  );
  if (!rows.length) throw new Error(`Position ${p.id} was already closed`);
}
