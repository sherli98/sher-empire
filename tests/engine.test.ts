import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { confirmAction, prepareAction } from "@/lib/actions";
import { dumpTables, restoreTables } from "@/lib/db/backup";
import { openDb, type Db } from "@/lib/db/client";
import { runScan } from "@/lib/engine";
import { runBacktest } from "@/lib/backtest";
import { DEFAULT_CONFIG } from "@/lib/config";
import { dashboard, logs, scorecards } from "@/lib/state";
import { SYMBOLS } from "@/lib/symbols";
import { clock, handler, series } from "./mock-market.mjs";

// Runs on the local database, or on a real Postgres when TEST_DATABASE_URL is set.
let db: Db;
let now = Date.UTC(2027, 0, 11, 15, 2, 30); // Monday, US market open
let feedDown = false;
const hooks: { headers: Record<string, string>; body: string }[] = [];

beforeAll(async () => {
  clock.now = () => now;
  process.env.ALERT_WEBHOOK_URL = "https://hooks.example/sher";
  process.env.ALERT_WEBHOOK_SECRET = "a-long-enough-test-secret";
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.startsWith("https://hooks.example")) { hooks.push({ headers: init!.headers as any, body: init!.body as string }); return new Response("ok"); }
    if (feedDown) throw new Error("feed down");
    let out = ""; const res = { statusCode: 200, setHeader() {}, end(b: string) { out = b; } };
    handler({ url: url.replace(/^https?:\/\/[^/]+/, "") }, res);
    return new Response(out, { status: res.statusCode });
  });
  db = await openDb({ url: process.env.TEST_DATABASE_URL });
});
afterAll(async () => { await db.close(); });

describe("autonomous scanning", () => {
  it("runs two simulated days and the books balance the whole way", async () => {
    let opened = 0, closed = 0, maxOpen = 0, maxMargin = 0;
    for (let i = 0; i < 576; i++) {
      const r = await runScan(db, "schedule", now);
      expect(r.status, r.message).toBe("done"); // a ledger mismatch would fail the scan
      opened += r.opened; closed += r.closed;
      const open = await db.query("SELECT margin, opened_at FROM positions WHERE status='open'");
      const [eq] = await db.query("SELECT equity FROM equity_history ORDER BY at DESC LIMIT 1");
      maxOpen = Math.max(maxOpen, open.length);
      maxMargin = Math.max(maxMargin, open.reduce((s, p) => s + p.margin, 0) / eq.equity);
      now += 300_000;
    }
    console.log({ opened, closed, maxOpen, maxMargin: +maxMargin.toFixed(3) });
    expect(opened).toBeGreaterThan(5);
    expect(maxOpen).toBeLessThanOrEqual(3);
    const [late] = await db.query("SELECT count(*)::int AS n FROM trades WHERE closed_at - opened_at > interval '61 minutes'");
    expect(late.n).toBe(0);
    const [stockLate] = await db.query("SELECT count(*)::int AS n FROM signal_log WHERE symbol='SPY' AND outcome='opened' AND reason LIKE '%closed%'");
    expect(stockLate.n).toBe(0);
  }, 600_000);

  it("logs all 19 symbols on every scan with a reason", async () => {
    const [bad] = await db.query("SELECT count(*)::int AS n FROM (SELECT scan_id FROM signal_log GROUP BY scan_id HAVING count(*) <> 19) x");
    const [blank] = await db.query("SELECT count(*)::int AS n FROM signal_log WHERE reason = ''");
    expect([bad.n, blank.n]).toEqual([0, 0]);
  });
  it("scores agents after four hours", async () => {
    const s = await scorecards(db);
    expect(s.agents).toHaveLength(12);
    expect(s.agents.filter((a) => a.scored >= 20).length).toBeGreaterThan(8);
    expect(s.agents.every((a) => a.weight >= 0.5 && a.weight <= 1.5)).toBe(true);
    expect(s.lessons.length).toBeGreaterThan(0);
  });
  it("sends signed alerts for profits and one daily report per day", () => {
    const events = hooks.map((h) => JSON.parse(h.body));
    const reports = events.filter((e) => e.event === "daily_pnl_report");
    expect(new Set(reports.map((e) => e.data.day)).size).toBe(reports.length);
    expect(reports.length).toBeGreaterThanOrEqual(2);
    expect(events.filter((e) => e.event === "profit_trade_closed").every((e) => e.data.netPnl > 0)).toBe(true);
    expect(hooks.every((h) => /^t=\d+,v1=[0-9a-f]{64}$/.test(h.headers["X-Sher-Signature"]))).toBe(true);
  });
  it("runs only one of several simultaneous scans", async () => {
    now += 300_000;
    const rs = await Promise.all(Array.from({ length: 5 }, () => runScan(db, "schedule", now)));
    expect(rs.filter((r) => r.status === "done")).toHaveLength(1);
    expect(rs.filter((r) => r.status === "skipped")).toHaveLength(4);
  });
  it("survives a dead feed without touching the book", async () => {
    now += 300_000; feedDown = true;
    const [before] = await db.query("SELECT cash FROM account");
    expect((await runScan(db, "schedule", now)).status).toBe("done");
    const [after] = await db.query("SELECT cash FROM account");
    expect(after.cash).toBe(before.cash);
    feedDown = false;
  });
});

describe("owner actions and storage rules", () => {
  it("needs both steps, and each confirmation works once", async () => {
    const p = await prepareAction(db, "update_config", { riskPct: 0.03 }, "test");
    expect(p.status).toBe(200);
    expect((await dashboard(db, "owner", now)).config.riskPct).toBe(0.06);
    expect((await confirmAction(db, p.body.token as string, "test")).status).toBe(200);
    expect((await dashboard(db, "owner", now)).config.riskPct).toBe(0.03);
    expect((await confirmAction(db, p.body.token as string, "test")).status).toBe(410);
  });
  it("blocks and records attempts past the limits", async () => {
    expect((await prepareAction(db, "update_config", { maxLeverage: 100 }, "test")).status).toBe(422);
    expect((await prepareAction(db, "approve_gate", {}, "test")).status).toBe(409);
    const rows = (await dashboard(db, "owner", now)).audit!;
    expect(rows.filter((r) => r.outcome === "blocked").map((r) => r.event)).toEqual(expect.arrayContaining(["config_rejected", "gate_approval"]));
    expect((await dashboard(db, "locked", now)).audit).toBeNull();
  });
  it("kill switch closes everything and stops entries", async () => {
    vi.spyOn(Date, "now").mockImplementation(() => now);
    now += 60_000;
    const p = await prepareAction(db, "kill_on", {}, "test");
    const r = await confirmAction(db, p.body.token as string, "test");
    expect(r.status).toBe(200);
    expect(await db.query("SELECT 1 FROM positions WHERE status='open'")).toHaveLength(0);
    now += 300_000;
    expect((await runScan(db, "schedule", now)).opened).toBe(0);
    vi.restoreAllMocks();
  });
  it("starts a clean paper run and keeps old trades", async () => {
    const [before] = await db.query("SELECT count(*)::int AS n FROM trades");
    await db.query("UPDATE trades SET opened_at = opened_at - interval '1 year'"); // simulated clock runs ahead of the database clock
    const p = await prepareAction(db, "new_run", {}, "test");
    expect((await confirmAction(db, p.body.token as string, "test")).status).toBe(200);
    const d = await dashboard(db, "owner", now);
    expect(d.account).toMatchObject({ equity: 10_000, maxDrawdown: 0, runNumber: 2 });
    expect(d.stats.trades).toBe(0);
    const [after] = await db.query("SELECT count(*)::int AS n FROM trades");
    expect(after.n).toBe(before.n);
    now += 300_000;
    expect((await runScan(db, "schedule", now)).status).toBe("done");
  });
  it("keeps the audit log append-only and closes a position once", async () => {
    await expect(db.query("UPDATE security_audit_log SET event='x'")).rejects.toThrow(/append-only/);
    await expect(db.query("DELETE FROM security_audit_log")).rejects.toThrow(/append-only/);
    await expect(db.query("TRUNCATE security_audit_log")).rejects.toThrow(/append-only/);
    await expect(db.query("INSERT INTO trades SELECT $1, position_id, symbol, side, entry_price, exit_price, qty, leverage, gross_pnl, fees, funding, net_pnl, r_multiple, reason, opened_at, closed_at FROM trades LIMIT 1", [randomUUID()])).rejects.toThrow(/unique|duplicate/i);
  });
  it("serves complete logs", async () => { expect((await logs(db)).signals.length).toBe(380); });
});

it("saves and restores the whole account exactly", async () => {
  const saved = await dumpTables(db);
  const copy = await openDb();
  await restoreTables(copy, JSON.parse(JSON.stringify(saved)));
  expect(await dumpTables(copy)).toEqual(saved);
  now += 300_000;
  expect((await runScan(copy, "github", now)).status).toBe("done");
  await expect(restoreTables(await openDb(), { version: 1, tables: {} })).rejects.toThrow(/incomplete/);
  await copy.close();
});

it("backtests with the live rules", async () => {
  const candles = series("BTC-USDT-SWAP", 5, 1500, now);
  const r = await runBacktest(SYMBOLS[0], candles, DEFAULT_CONFIG, 10_000);
  console.log(r.stats, r.reasons, r.endEquity);
  expect(r.stats.trades).toBeGreaterThan(0);
  expect(r.endEquity).toBeGreaterThan(0);
  expect(r.equity.length).toBeLessThanOrEqual(121);
});
