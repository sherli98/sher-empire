import { equityOf, netSoFar, unrealized } from "./accounting";
import { ANALYSTS } from "./agents/roster";
import { HARD_LIMITS } from "./config";
import type { Db, Queryable } from "./db/client";
import { loadOpenPositions } from "./db/positions";
import { activeBlackout, loadMacroCalendar, upcomingEvents } from "./events";
import { REPEATS_FOR_CANDIDATE } from "./lessons";
import { isSimulatedFeed } from "./market/feeds";
import { marketStatus } from "./market/hours";
import { realMoneyGate, tradeStats, worstCaseLossPct } from "./metrics";
import { agentScores } from "./scorecards";
import type { OwnerState } from "./security/owner";
import { loadSettings, localClock, reportTimezone } from "./settings";
import { SYMBOLS } from "./symbols";
import type { AgentVote } from "./types";
import { webhookStatus } from "./webhooks";

const STAGES = ["Scanned", "Live data", "Signal", "Traders agree", "Risk cleared", "Executed"];
async function funnel(q: Queryable, where: string, params: unknown[]) {
  const [r] = await q.query(`SELECT ${STAGES.map((_, i) => `count(*) FILTER (WHERE stage >= ${i + 1})::int AS s${i + 1}`).join(", ")} FROM signal_log WHERE ${where}`, params);
  return STAGES.map((label, i) => ({ label, count: r[`s${i + 1}`] as number }));
}
export async function readinessGate(q: Queryable) {
  const { gateApprovedAt } = await loadSettings(q);
  const [a] = await q.query("SELECT max_drawdown, run_started_at FROM account WHERE id = 1");
  const stats = tradeStats((await q.query("SELECT net_pnl AS net, r_multiple AS r, fees FROM trades WHERE opened_at >= $1", [a.run_started_at])) as any);
  const [h] = await q.query("SELECT count(*)::int AS n FROM daily_state WHERE halted");
  return { stats, gate: realMoneyGate(stats, a.max_drawdown, h.n, gateApprovedAt) };
}

export async function dashboard(q: Db, owner: OwnerState, nowMs = Date.now()) {
  const settings = await loadSettings(q);
  const [account] = await q.query("SELECT * FROM account WHERE id = 1");
  const open = await loadOpenPositions(q);
  const equity = equityOf(account.cash, open);
  const [today] = await q.query("SELECT * FROM daily_state WHERE day = $1", [localClock(nowMs).day]);
  const [lastScan] = await q.query("SELECT * FROM scans ORDER BY started_at DESC LIMIT 1");
  const [lastDone] = await q.query("SELECT id FROM scans WHERE status = 'done' ORDER BY started_at DESC LIMIT 1");
  const snapshots = new Map((await q.query("SELECT symbol, data, updated_at FROM symbol_snapshots")).map((r) => [r.symbol, r]));
  const executions = await q.query("SELECT id, position_id, symbol, side, kind, price, qty, fee, net_pnl, reason, at FROM executions ORDER BY at DESC, kind LIMIT 60");
  const calendar = loadMacroCalendar(nowMs);
  const { stats, gate } = await readinessGate(q);
  const history = await q.query("SELECT at, equity FROM equity_history WHERE at > $1 AND at >= $2 ORDER BY at", [new Date(nowMs - 7 * 86_400_000).toISOString(), account.run_started_at]);
  const step = Math.max(1, Math.ceil(history.length / 100));

  return {
    now: nowMs, simulatedFeed: isSimulatedFeed(), owner, database: q.kind,
    account: {
      equity, cash: account.cash as number, margin: open.reduce((s, p) => s + p.margin, 0), unrealized: open.reduce((s, p) => s + unrealized(p), 0),
      start: account.starting_balance as number, maxDrawdown: account.max_drawdown as number, runNumber: account.run_number as number,
      drawdownHalt: 1 - equity / Math.max(account.peak_equity, equity) >= settings.config.maxDrawdownHaltPct,
      dayPnl: today ? equity - today.start_equity : 0, halted: (today?.halted as boolean) ?? false,
      history: history.filter((_, i) => (history.length - 1 - i) % step === 0).map((h) => h.equity as number),
    },
    stats, gate,
    killSwitch: settings.killSwitch, config: settings.config, limits: HARD_LIMITS, worstCaseLossPct: worstCaseLossPct(settings.config),
    funnel: {
      latest: await funnel(q, "scan_id = $1", [lastDone?.id ?? "00000000-0000-0000-0000-000000000000"]),
      day: await funnel(q, "at > $1", [new Date(nowMs - 86_400_000).toISOString()]),
    },
    symbols: SYMBOLS.map((s) => {
      const st = marketStatus(s.cls, nowMs);
      const snap = snapshots.get(s.symbol);
      return {
        symbol: s.symbol, name: s.name, cls: s.cls, tradingView: s.tradingView, decimals: s.decimals, open: st.open, status: st.reason,
        updatedAt: snap ? new Date(snap.updated_at).getTime() : null, ...(snap?.data as SnapshotData | undefined),
      };
    }),
    positions: open.map((p) => ({ ...p, unrealized: unrealized(p), netIfClosed: netSoFar(p) + unrealized(p) })),
    executions: executions as any as Execution[],
    agents: await agentScores(q),
    scan: lastScan ? { trigger: lastScan.trigger, status: lastScan.status, startedAt: new Date(lastScan.started_at).getTime(), warnings: lastScan.warnings as string[] } : null,
    macro: { source: calendar.source, warning: calendar.warning, blackout: activeBlackout(calendar, nowMs), upcoming: upcomingEvents(calendar, nowMs) },
    webhook: webhookStatus(), reportTimezone: reportTimezone(),
    audit: owner === "owner" || owner === "github" ? ((await q.query("SELECT id, event, outcome, actor, detail, at FROM security_audit_log ORDER BY id DESC LIMIT 30")) as any as AuditRow[]) : null,
  };
}

export interface SnapshotData {
  price: number; asOfMs: number; changePct: number; spark: number[]; spreadBps: number | null; fundingRate: number | null; outcome: string; reason: string;
  council: { votes: AgentVote[]; consensus: number; direction: "long" | "short" | "flat"; conviction: number; tradersFor: number; regime: string } | null;
}
export interface Execution { id: string; position_id: string; symbol: string; side: "long" | "short"; kind: "open" | "partial" | "close"; price: number; qty: number; fee: number; net_pnl: number; reason: string; at: string }
export interface AuditRow { id: number; event: string; outcome: string; actor: string; detail: Record<string, unknown>; at: string }
export type Dashboard = Awaited<ReturnType<typeof dashboard>> & { repoUrl?: string | null };

export async function logs(q: Queryable) {
  return {
    signals: (await q.query("SELECT id::float8 AS id, symbol, direction, conviction, stage, outcome, reason, at FROM signal_log ORDER BY at DESC, stage DESC, conviction DESC LIMIT 380")) as any as { id: number; symbol: string; direction: string; conviction: number; stage: number; outcome: string; reason: string; at: string }[],
    trades: (await q.query("SELECT id, symbol, side, entry_price, exit_price, leverage, gross_pnl, fees, funding, net_pnl, r_multiple, reason, opened_at, closed_at FROM trades ORDER BY closed_at DESC LIMIT 200")) as any as { id: string; symbol: string; side: string; entry_price: number; exit_price: number; leverage: number; gross_pnl: number; fees: number; funding: number; net_pnl: number; r_multiple: number; reason: string; opened_at: string; closed_at: string }[],
  };
}

export async function scorecards(q: Queryable) {
  return {
    agents: await agentScores(q), analysts: ANALYSTS.length,
    lessons: (await q.query("SELECT id::float8 AS id, pattern, lesson, created_at, count(*) OVER (PARTITION BY pattern)::int AS repeats FROM lessons ORDER BY created_at DESC LIMIT 40")) as any as { id: number; pattern: string; lesson: string; created_at: string; repeats: number }[],
    candidates: (await q.query("SELECT pattern, count(*)::int AS repeats, max(created_at) AS last_at FROM lessons WHERE pattern LIKE '%(loss)' GROUP BY pattern HAVING count(*) >= $1 ORDER BY count(*) DESC", [REPEATS_FOR_CANDIDATE])) as any as { pattern: string; repeats: number }[],
    backtests: (await q.query("SELECT id, symbol, days, result, created_at FROM backtests ORDER BY created_at DESC LIMIT 8")) as any as { id: string; symbol: string; days: number; result: import("./backtest").BacktestResult; created_at: string }[],
  };
}
export type Logs = Awaited<ReturnType<typeof logs>>;
export type Scorecards = Awaited<ReturnType<typeof scorecards>>;
