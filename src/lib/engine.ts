import { randomUUID } from "node:crypto";
import { dirOf, equityOf, exitLedger, fundingLedger, netSoFar, openLedger, reconcile, type ExitResult } from "./accounting";
import { runCouncil, MIN_CANDLES, type CouncilResult } from "./agents/council";
import type { EngineConfig } from "./config";
import { withBookLock } from "./db/book-lock";
import type { Db, Queryable } from "./db/client";
import { insertPosition, loadOpenPositions, updatePosition } from "./db/positions";
import { activeBlackout, loadMacroCalendar, type MacroEvent } from "./events";
import { lessonFor } from "./lessons";
import { fetchCandles, fetchFunding, fetchOrderBook, INTERVAL_MS, mapLimit, spreadBps, walkBook } from "./market/feeds";
import { marketStatus, newYork, type MarketStatus } from "./market/hours";
import { tradeStats } from "./metrics";
import { replayCandles, type MonitorConfig } from "./position";
import { sizeFastScalpPosition } from "./risk";
import { agentScores } from "./scorecards";
import { audit } from "./security/audit";
import { loadSettings, localClock } from "./settings";
import { SYMBOLS, type SymbolSpec } from "./symbols";
import type { Candle, CloseReason, Funding, OrderBook, Position, Side } from "./types";
import { deliverWebhooks, enqueueWebhook } from "./webhooks";

export type ScanTrigger = "schedule" | "manual" | "kill" | "github";
export interface ScanResult { status: "done" | "skipped" | "failed"; message: string; scanId?: string; opened: number; closed: number }

interface MarketData {
  spec: SymbolSpec;
  status: MarketStatus;
  candles5: Candle[];
  price: number | null;
  asOfMs: number;
  book?: OrderBook;
  funding?: Funding;
  bars1m?: Candle[];
  error?: string;
}

const FIVE_MIN = INTERVAL_MS["5m"];
const SCORE_AFTER_MS = 4 * 3_600_000;
/** Yahoo futures quotes run about 10 minutes behind, so commodities get more room. */
const staleAfterMs = (spec: SymbolSpec) => (spec.cls === "commodity" ? 30 : 15) * 60_000;
const MAX_SPREAD_BPS = 8;

export const monitorConfig = (cfg: EngineConfig, spec: SymbolSpec): MonitorConfig => ({
  maxHoldMinutes: cfg.maxHoldMinutes, takerFeeRate: cfg.takerFeeRate, trailAtrMult: cfg.trailAtrMult, slippage: spec.slippageBps / 10_000,
});
/** Market orders fill slightly worse than the trigger price. */
export const slipped = (price: number, side: Side, leg: "entry" | "exit", bps: number) =>
  price * (1 + ((side === "long") === (leg === "entry") ? 1 : -1) * (bps / 10_000));

async function loadMarket(spec: SymbolSpec, nowMs: number, heldSince: number | undefined, wantsQuote: boolean): Promise<MarketData> {
  const status = marketStatus(spec.cls, nowMs);
  const data: MarketData = { spec, status, candles5: [], price: null, asOfMs: 0 };
  if (!status.open && heldSince === undefined && !wantsQuote) return data;
  try {
    const [candles, book, funding, bars1m] = await Promise.all([
      fetchCandles(spec, "5m", spec.source === "okx" ? 600 : 1000),
      spec.source === "okx" ? fetchOrderBook(spec) : undefined,
      spec.source === "okx" ? fetchFunding(spec) : undefined,
      heldSince !== undefined ? fetchCandles(spec, "1m", 300) : undefined,
    ]);
    if (!candles.length) throw new Error("no candles returned");
    const newest = candles[candles.length - 1];
    data.price = newest.c;
    data.asOfMs = Math.min(nowMs, newest.t + FIVE_MIN);
    data.candles5 = candles.filter((c) => c.t + FIVE_MIN <= nowMs);
    data.book = book; data.funding = funding; data.bars1m = bars1m;
  } catch (e) { data.error = (e as Error).message; }
  return data;
}

async function applyExit(q: Queryable, ctx: { cash: number }, pos: Position, ex: ExitResult, atMs: number, spec: SymbolSpec): Promise<Position> {
  ctx.cash += ex.cashDelta;
  const at = new Date(atMs).toISOString();
  const closed = ex.position.qty === 0;
  await q.query(
    "INSERT INTO executions (id, position_id, symbol, side, kind, price, qty, fee, net_pnl, reason, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
    [randomUUID(), pos.id, pos.symbol, pos.side, closed ? "close" : "partial", ex.position.markPrice, ex.qty, ex.fee, ex.legNet, ex.reason, at]);
  await updatePosition(q, ex.position, closed);
  if (!closed) return ex.position;

  const p = ex.position;
  const net = netSoFar(p);
  const r = net / p.riskUsd;
  const tradeId = randomUUID();
  await q.query(
    `INSERT INTO trades (id, position_id, symbol, side, entry_price, exit_price, qty, leverage, gross_pnl, fees, funding, net_pnl, r_multiple, reason, opened_at, closed_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [tradeId, p.id, p.symbol, p.side, p.entryPrice, p.markPrice, p.initialQty, p.leverage, p.grossPnl, p.feesPaid, p.fundingPaid, net, r, ex.reason, new Date(p.openedAtMs).toISOString(), at]);
  // Split the trade's R between agents by how hard each one pushed for or against it.
  const pull = p.votes.reduce((s, v) => s + Math.abs(v.score * v.weight), 0);
  for (const v of p.votes) {
    if (pull > 0 && v.score !== 0) {
      await q.query("INSERT INTO agent_trade_r (agent, trade_id, r) VALUES ($1,$2,$3)", [v.agent, tradeId, (r * dirOf(p.side) * v.score * v.weight) / pull]);
    }
  }
  const { pattern, lesson } = lessonFor(p, ex.reason, r, spec.cls);
  await q.query("INSERT INTO lessons (trade_id, pattern, lesson, created_at) VALUES ($1,$2,$3,$4)", [tradeId, pattern, lesson, at]);
  if (net > 0) {
    await enqueueWebhook(q, "profit_trade_closed", `trade:${p.id}`, {
      tradeId, symbol: p.symbol, side: p.side, netPnl: +net.toFixed(2), rMultiple: +r.toFixed(2), entryPrice: p.entryPrice, exitPrice: p.markPrice, reason: ex.reason, closedAt: at,
    });
  }
  return p;
}

async function managePosition(q: Queryable, ctx: { cash: number }, pos: Position, m: MarketData, cfg: EngineConfig, nowMs: number, flatten: boolean): Promise<Position> {
  const { spec } = m;
  const mon = monitorConfig(cfg, spec);
  let p = pos;
  const exit = (fraction: number, price: number, reason: CloseReason | "take_profit_1", atMs: number) =>
    applyExit(q, ctx, p, exitLedger(p, fraction, slipped(price, p.side, "exit", spec.slippageBps), cfg.takerFeeRate, reason), atMs, spec);

  const closedBars = (m.bars1m ?? []).filter((b) => b.t >= p.lastCheckedAtMs && b.t + 60_000 <= nowMs);
  // The forming minute only contributes its latest price. It is replayed in full once it closes.
  const live = m.price !== null ? [{ t: nowMs, o: m.price, h: m.price, l: m.price, c: m.price, v: 0 }] : [];

  // Funding falls due on a timestamp. Charge it on the size held at that moment.
  const settle = async (untilMs: number, mark: number) => {
    if (p.nextFundingAtMs === null || untilMs < p.nextFundingAtMs) return;
    const f = fundingLedger(p, mark, p.fundingRate);
    ctx.cash += f.cashDelta;
    p = { ...f.position, nextFundingAtMs: m.funding && m.funding.nextAtMs > p.nextFundingAtMs ? m.funding.nextAtMs : p.nextFundingAtMs + 8 * 3_600_000, fundingRate: m.funding?.rate ?? p.fundingRate };
  };

  for (const [bars, size] of [[closedBars, 60_000], [live, 0]] as const) {
    for (const bar of bars) {
      await settle(bar.t, bar.o);
      const { position: walked, events } = replayCandles(p, [bar], size, mon);
      for (const e of events) {
        if (e.kind === "partial") {
          p = { ...p, partialTaken: true, stopPrice: e.newStopPrice, bestPrice: e.bestPrice };
          p = await exit(0.5, e.price, "take_profit_1", Math.min(e.atMs, nowMs));
        } else {
          return exit(1, e.price, e.reason, Math.min(e.atMs, nowMs));
        }
      }
      p = { ...p, stopPrice: walked.stopPrice, bestPrice: walked.bestPrice, markPrice: walked.markPrice };
    }
  }
  if (closedBars.length) p = { ...p, lastCheckedAtMs: closedBars[closedBars.length - 1].t + 60_000 };
  if (m.funding && p.nextFundingAtMs !== null && m.funding.nextAtMs === p.nextFundingAtMs) p = { ...p, fundingRate: m.funding.rate };
  if (flatten) return exit(1, p.markPrice, "kill_switch", nowMs);
  await updatePosition(q, p, false);
  return p;
}

function changePct(spec: SymbolSpec, candles: Candle[], price: number, nowMs: number): number {
  let ref: Candle | undefined;
  if (spec.cls === "stock" || spec.cls === "index") {
    const today = newYork(candles[candles.length - 1].t).date;
    for (let i = candles.length - 1; i >= 0 && !ref; i--) if (newYork(candles[i].t).date !== today) ref = candles[i];
  } else {
    for (let i = candles.length - 1; i >= 0 && !ref; i--) if (candles[i].t + FIVE_MIN <= nowMs - 86_400_000) ref = candles[i];
  }
  ref ??= candles[0];
  return ref ? price / ref.c - 1 : 0;
}

const sparkline = (c: Candle[]) => {
  const w = c.slice(-96);
  const step = Math.max(1, Math.floor(w.length / 32));
  return w.filter((_, i) => (w.length - 1 - i) % step === 0).map((x) => x.c);
};

async function scoreDueDecisions(q: Queryable, markets: Map<string, MarketData>, nowMs: number) {
  const due = await q.query("SELECT id, symbol, direction, price, decided_at, due_at FROM agent_decisions WHERE due_at <= $1 AND move_pct IS NULL AND NOT expired ORDER BY due_at LIMIT 3000", [new Date(nowMs).toISOString()]);
  const ids: number[] = [], moves: number[] = [], hits: boolean[] = [], dead: number[] = [];
  for (const d of due) {
    const dueMs = new Date(d.due_at).getTime(), madeMs = new Date(d.decided_at).getTime();
    const bars = markets.get(d.symbol)?.candles5 ?? [];
    let bar: Candle | undefined;
    for (let i = bars.length - 1; i >= 0; i--) if (bars[i].t + FIVE_MIN <= dueMs + FIVE_MIN) { bar = bars[i]; break; }
    // After a session close the last traded price stands in, if it is at least 30 minutes after the call.
    if (bar && bar.t + FIVE_MIN >= madeMs + 30 * 60_000) {
      const move = bar.c / d.price - 1;
      ids.push(d.id); moves.push(move); hits.push(Math.sign(move) === d.direction);
    } else if (nowMs - dueMs > 86_400_000) dead.push(d.id);
  }
  if (ids.length) {
    await q.query("UPDATE agent_decisions a SET move_pct = x.m, correct = x.h FROM unnest($1::bigint[], $2::float8[], $3::boolean[]) AS x(id, m, h) WHERE a.id = x.id", [ids, moves, hits]);
  }
  if (dead.length) await q.query("UPDATE agent_decisions SET expired = true WHERE id = ANY($1::bigint[])", [dead]);
}

export async function runScan(db: Db, trigger: ScanTrigger, nowMs = Date.now()): Promise<ScanResult> {
  const at = new Date(nowMs).toISOString();
  const { config: cfg } = await loadSettings(db);

  // One scan at a time, and the scheduler never runs faster than the chosen interval.
  const scanId = randomUUID();
  const minGapMs = trigger === "kill" ? 0 : trigger === "manual" ? 15_000 : trigger === "github" ? Math.max(1, cfg.scanIntervalMinutes - 3) * 60_000 // GitHub starts runs unevenly
    : cfg.scanIntervalMinutes * 60_000 - 20_000;
  const claimed = await withBookLock(db, async (q) => {
    const [prev] = await q.query("SELECT started_at, status FROM scans ORDER BY started_at DESC LIMIT 1");
    const age = prev ? nowMs - new Date(prev.started_at).getTime() : Infinity;
    if (trigger !== "kill" && (age < minGapMs || (prev?.status === "running" && age < 90_000))) return false;
    await q.query("INSERT INTO scans (id, trigger, started_at) VALUES ($1,$2,$3)", [scanId, trigger, at]);
    return true;
  });
  if (!claimed) return { status: "skipped", message: "A scan just ran. Try again in a few seconds.", opened: 0, closed: 0 };

  try {
    const result = await scan(db, scanId, cfg, nowMs);
    await deliverWebhooks(db).catch((e) => console.error("[webhooks]", e.message));
    return { status: "done", message: `Scan finished: ${result.opened} opened, ${result.closed} closed.`, scanId, ...result };
  } catch (e) {
    const message = (e as Error).message;
    console.error("[scan]", e);
    await db.query("UPDATE scans SET status='failed', finished_at=now(), warnings=$2 WHERE id=$1", [scanId, JSON.stringify([message])]);
    return { status: "failed", message: `Scan failed: ${message}`, scanId, opened: 0, closed: 0 };
  }
}

async function scan(db: Db, scanId: string, cfg: EngineConfig, nowMs: number) {
  const at = new Date(nowMs).toISOString();
  const warnings: string[] = [];

  // --- 1. Network, outside the lock ---------------------------------------
  const held = new Map((await loadOpenPositions(db)).map((p) => [p.symbol, p.lastCheckedAtMs]));
  const fresh = new Set((await db.query("SELECT symbol FROM symbol_snapshots WHERE updated_at > $1", [new Date(nowMs - 3_600_000).toISOString()])).map((r) => r.symbol));
  const list = await mapLimit(SYMBOLS, 5, (s) => loadMarket(s, nowMs, held.get(s.symbol), !fresh.has(s.symbol)));
  const markets = new Map(list.map((m) => [m.spec.symbol, m]));
  const failed = list.filter((m) => m.error);
  if (failed.length) warnings.push(`No data for ${failed.map((m) => m.spec.symbol).join(", ")}: ${failed[0].error}`);
  const calendar = loadMacroCalendar(nowMs);
  if (calendar.warning) warnings.push(calendar.warning);
  const blackout = activeBlackout(calendar, nowMs);
  const nextEvent = calendar.events.find((e) => e.atMs > nowMs);

  // --- 2. Everything that touches the book, in one locked transaction -------
  const result = await withBookLock(db, async (q) => {
    await scoreDueDecisions(q, markets, nowMs);
    const weights = Object.fromEntries((await agentScores(q)).map((a) => [a.agent, a.weight]));
    const { killSwitch } = await loadSettings(q);
    const [account] = await q.query("SELECT * FROM account WHERE id = 1");
    const ctx = { cash: account.cash as number };
    let open: Position[] = [];
    let closed = 0, opened = 0;

    for (const pos of await loadOpenPositions(q)) {
      const m = markets.get(pos.symbol)!;
      if (m.price === null) warnings.push(`${pos.symbol} position could not be checked, no live price`);
      const after = m.price === null && !killSwitch ? pos : await managePosition(q, ctx, pos, m, cfg, nowMs, killSwitch);
      if (after.qty > 0) open.push(after); else closed++;
    }

    // Daily and lifetime loss limits, measured on equity after exits.
    const equity = equityOf(ctx.cash, open);
    const { day, hour } = localClock(nowMs);
    await q.query("INSERT INTO daily_state (day, start_equity) VALUES ($1,$2) ON CONFLICT (day) DO NOTHING", [day, equity]);
    const [today] = await q.query("SELECT * FROM daily_state WHERE day = $1", [day]);
    const dayLoss = 1 - equity / today.start_equity;
    let halted: boolean = today.halted;
    if (!halted && dayLoss >= cfg.dailyLossHaltPct) {
      halted = true;
      await q.query("UPDATE daily_state SET halted = true WHERE day = $1", [day]);
      await audit(q, "daily_loss_halt", "info", "engine", { day, lossPct: +(dayLoss * 100).toFixed(2) });
    }
    const peak = Math.max(account.peak_equity, equity);
    const drawdown = 1 - equity / peak;

    // --- 3. Council, gates and entries, strongest conviction first ---------
    const recent = await q.query("SELECT symbol, max(closed_at) AS at FROM trades WHERE closed_at > $1 GROUP BY symbol", [new Date(nowMs - cfg.cooldownMinutes * 60_000).toISOString()]);
    const cooling = new Set(recent.map((r) => r.symbol));
    const sampled = new Set((await q.query("SELECT DISTINCT symbol FROM agent_decisions WHERE decided_at > $1", [new Date(nowMs - 3_600_000 + 60_000).toISOString()])).map((r) => r.symbol));

    type Evaluated = { m: MarketData; council?: CouncilResult; skip?: string };
    const evaluated: Evaluated[] = list.map((m) => {
      if (!m.status.open) return { m, skip: m.status.reason };
      if (m.error) return { m, skip: `No market data: ${m.error}` };
      if (nowMs - m.asOfMs > staleAfterMs(m.spec)) return { m, skip: `Price is ${Math.round((nowMs - m.asOfMs) / 60_000)} minutes old, market looks closed` };
      if (m.candles5.length < MIN_CANDLES) return { m, skip: `Only ${m.candles5.length} candles, needs ${MIN_CANDLES}` };
      const council = runCouncil({
        candles5: m.candles5.slice(-600), book: m.book, funding: m.funding, weights,
        hoursToEvent: nextEvent ? (nextEvent.atMs - nowMs) / 3_600_000 : undefined,
      });
      return { m, council };
    }).sort((a, b) => (b.council?.conviction ?? -1) - (a.council?.conviction ?? -1));

    for (const { m, council, skip } of evaluated) {
      const { spec } = m;
      let stage = skip ? 1 : 2, outcome = "skipped", reason = skip ?? "";
      if (council) {
        const gate = await tryEnter({ q, ctx, m, council, open, cfg, equity: equityOf(ctx.cash, open), drawdown, halted, killSwitch, cooling, blackout, nowMs });
        ({ stage, outcome, reason } = gate);
        if (gate.position) { open.push(gate.position); opened++; }

        // One scored call per agent, symbol and hour. Five-minute repeats are nearly the same call.
        if (!sampled.has(spec.symbol)) {
          const stopPct = Math.max((council.atr15m * cfg.stopAtrMult) / m.price!, (cfg.takerFeeRate * 2) / 0.2);
          const rows = council.votes.filter((v) => v.direction !== "flat").map((v) => [v.agent, v.direction === "long" ? 1 : -1, 0.5 + Math.abs(v.score) / 2, false] as [string, number, number, boolean]);
          if (gate.vetoed) rows.push(["Levi", council.direction === "long" ? 1 : -1, council.conviction / 100, true]);
          for (const [agent, dir, conf, veto] of rows) {
            await q.query("INSERT INTO agent_decisions (agent, symbol, direction, confidence, price, stop_pct, is_veto, decided_at, due_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
              [agent, spec.symbol, dir, conf, m.price, stopPct, veto, at, new Date(nowMs + SCORE_AFTER_MS).toISOString()]);
          }
        }
      }
      await q.query("INSERT INTO signal_log (scan_id, symbol, direction, conviction, stage, outcome, reason, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [scanId, spec.symbol, council?.direction ?? "flat", council?.conviction ?? 0, stage, outcome, reason, at]);
      if (m.price !== null) {
        await q.query("INSERT INTO symbol_snapshots (symbol, data, updated_at) VALUES ($1,$2,$3) ON CONFLICT (symbol) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at",
          [spec.symbol, JSON.stringify({
            price: m.price, asOfMs: m.asOfMs, changePct: m.candles5.length ? changePct(spec, m.candles5, m.price, nowMs) : 0, spark: sparkline(m.candles5),
            spreadBps: m.book ? spreadBps(m.book) : null, fundingRate: m.funding?.rate ?? null, outcome, reason,
            council: council ? { ...council, votes: council.votes } : null,
          }), at]);
      }
    }

    // --- 4. Close the books and prove they balance -------------------------
    const finalEquity = equityOf(ctx.cash, open);
    const finalPeak = Math.max(peak, finalEquity);
    await q.query("UPDATE account SET cash=$1, peak_equity=$2, max_drawdown=greatest(max_drawdown, $3) WHERE id=1", [ctx.cash, finalPeak, 1 - finalEquity / finalPeak]);
    await q.query("INSERT INTO equity_history (at, equity, cash) VALUES ($1,$2,$3) ON CONFLICT (at) DO NOTHING", [at, finalEquity, ctx.cash]);
    const [{ net }] = await q.query("SELECT coalesce(sum(net_pnl), 0)::float8 AS net FROM trades WHERE opened_at >= $1", [account.run_started_at]);
    const books = reconcile(account.starting_balance, ctx.cash, open, net);
    // Throwing rolls the whole scan back, so a mismatch is never saved.
    if (!books.ok) throw new Error(`Ledger does not balance by $${books.diff.toFixed(4)}, scan rolled back`);

    if (hour >= 21 && !today.reported) {
      const since = await q.query("SELECT net_pnl AS net, r_multiple AS r, fees FROM trades WHERE closed_at > $1", [new Date(nowMs - 86_400_000).toISOString()]);
      const s = tradeStats(since as any);
      await enqueueWebhook(q, "daily_pnl_report", `daily:${day}`, {
        day, equity: +finalEquity.toFixed(2), dayPnl: +(finalEquity - today.start_equity).toFixed(2), dayPnlPct: +((finalEquity / today.start_equity - 1) * 100).toFixed(2),
        closedTradesLast24h: s.trades, winRate: +s.winRate.toFixed(3), netClosedLast24h: +s.netPnl.toFixed(2), feesLast24h: +s.fees.toFixed(2), openPositions: open.length, lossHalt: halted,
      });
      await q.query("UPDATE daily_state SET reported = true WHERE day = $1", [day]);
    }
    await q.query("UPDATE scans SET status='done', finished_at=now(), opened=$2, closed=$3, warnings=$4 WHERE id=$1", [scanId, opened, closed, JSON.stringify(warnings)]);
    // Bulky history has a shelf life. Trades, executions, lessons and the audit log are kept forever.
    const old = (days: number) => new Date(nowMs - days * 86_400_000).toISOString();
    await q.query("DELETE FROM signal_log WHERE at < $1", [old(14)]);
    await q.query("DELETE FROM scans WHERE started_at < $1", [old(14)]);
    await q.query("DELETE FROM agent_decisions WHERE decided_at < $1", [old(60)]);
    await q.query("DELETE FROM confirmations WHERE expires_at < $1", [at]);
    return { opened, closed };
  });
  return result;
}

interface EntryContext {
  q: Queryable; ctx: { cash: number }; m: MarketData; council: CouncilResult; open: Position[]; cfg: EngineConfig; equity: number;
  drawdown: number; halted: boolean; killSwitch: boolean; cooling: Set<string>; blackout: MacroEvent | null; nowMs: number;
}
interface EntryOutcome { stage: number; outcome: "skipped" | "vetoed" | "opened"; reason: string; position?: Position; vetoed?: boolean }

/** Funnel stages: 1 scanned, 2 live data, 3 signal, 4 traders agree, 5 risk cleared, 6 executed. */
async function tryEnter(c: EntryContext): Promise<EntryOutcome> {
  const { m, council, cfg, open, nowMs } = c;
  const { spec } = m;
  const skip = (stage: number, reason: string): EntryOutcome => ({ stage, outcome: "skipped", reason });
  const veto = (reason: string): EntryOutcome => ({ stage: 4, outcome: "vetoed", reason: `Levi veto: ${reason}`, vetoed: true });

  if (council.direction === "flat") return skip(2, "No clear direction");
  if (council.conviction < cfg.minConviction) return skip(2, `Conviction ${council.conviction.toFixed(0)} is below ${cfg.minConviction}`);
  if (council.tradersFor < 2) return skip(3, `Only ${council.tradersFor} of 3 traders agree, needs 2`);
  const side: Side = council.direction;

  if (c.killSwitch) return skip(4, "Kill switch is on");
  if (c.halted) return skip(4, "Daily loss halt is active until tomorrow");
  if (open.some((p) => p.symbol === spec.symbol)) return skip(4, "Already holding this symbol");
  if (open.length >= cfg.maxOpenPositions) return skip(4, `All ${cfg.maxOpenPositions} position slots are in use`);
  if (c.cooling.has(spec.symbol)) return skip(4, `Cooling down for ${cfg.cooldownMinutes} minutes after the last close`);
  if (m.status.minutesToClose < cfg.maxHoldMinutes) return skip(4, `Market closes in ${m.status.minutesToClose} minutes, less than the max hold`);

  if (c.drawdown >= cfg.maxDrawdownHaltPct) return veto(`drawdown ${(c.drawdown * 100).toFixed(1)}% has reached the halt level`);
  if (c.blackout) return veto(`${c.blackout.kind} release window`);
  if (m.book && spreadBps(m.book) > MAX_SPREAD_BPS) return veto(`spread is ${spreadBps(m.book).toFixed(1)} bps`);
  const used = open.reduce((s, p) => s + p.margin, 0);
  const marginLeft = Math.min(c.equity * cfg.maxPortfolioMarginPct - used, c.ctx.cash / (1 + cfg.maxLeverage * cfg.takerFeeRate));
  if (marginLeft < cfg.minMarginUsd) return veto(`portfolio margin is at ${((used / c.equity) * 100).toFixed(0)}% of equity`);

  const dir = dirOf(side);
  const stopFrom = (entry: number) => entry - dir * council.atr15m * cfg.stopAtrMult;
  const first = sizeFastScalpPosition(c.equity, m.price!, stopFrom(m.price!), council.conviction, side, cfg, marginLeft);
  if (!first.ok) return skip(4, first.reason);

  let entry = slipped(m.price!, side, "entry", spec.slippageBps);
  if (m.book) {
    const filled = walkBook(side === "long" ? m.book.asks : m.book.bids, first.size.qty);
    if (filled === null) return veto("order book is too thin for this size");
    if (Math.abs(filled / m.price! - 1) > 0.0015) return veto("fill would be more than 15 bps from the last price");
    entry = filled;
  }
  // Size again from the real fill, so risk and targets are measured from what was paid.
  const sized = sizeFastScalpPosition(c.equity, entry, stopFrom(entry), council.conviction, side, cfg, marginLeft);
  if (!sized.ok) return skip(4, sized.reason);
  const { size } = sized;
  const stopDistance = Math.abs(entry - size.stopPrice);

  const { position, entryFee, cashDelta } = openLedger({
    id: randomUUID(), symbol: spec.symbol, side, qty: size.qty, initialQty: size.qty, entryPrice: entry, markPrice: m.price!,
    stopPrice: size.stopPrice, initialStop: size.stopPrice, tp1Price: entry + dir * stopDistance * cfg.tp1R, tp2Price: entry + dir * stopDistance * cfg.tp2R,
    bestPrice: entry, atr15m: council.atr15m, leverage: size.leverage, margin: size.margin, initialMargin: size.margin, riskUsd: size.riskUsd,
    partialTaken: false, conviction: council.conviction, regime: council.regime, votes: council.votes.map(({ agent, score, weight }) => ({ agent, score, weight })),
    fundingRate: m.funding?.rate ?? 0, nextFundingAtMs: m.funding && m.funding.nextAtMs > nowMs ? m.funding.nextAtMs : null,
    openedAtMs: nowMs, lastCheckedAtMs: Math.ceil(nowMs / 60_000) * 60_000,
  }, cfg.takerFeeRate);
  c.ctx.cash += cashDelta;
  await insertPosition(c.q, position);
  const note = `${side} at ${size.leverage}x, conviction ${council.conviction.toFixed(0)}${size.capped ? ", size cut to the margin limit" : ""}`;
  await c.q.query("INSERT INTO executions (id, position_id, symbol, side, kind, price, qty, fee, net_pnl, reason, at) VALUES ($1,$2,$3,$4,'open',$5,$6,$7,$8,$9,$10)",
    [randomUUID(), position.id, spec.symbol, side, entry, size.qty, entryFee, -entryFee, note, new Date(nowMs).toISOString()]);
  return { stage: 6, outcome: "opened", reason: `Opened ${note}`, position };
}

