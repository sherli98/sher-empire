import { describe, expect, it } from "vitest";
import { equityOf, exitLedger, fundingLedger, netSoFar, openLedger, reconcile } from "@/lib/accounting";
import { dynamicWeight } from "@/lib/agents/weights";
import { DEFAULT_CONFIG, validateConfig } from "@/lib/config";
import { activeBlackout, loadMacroCalendar } from "@/lib/events";
import { marketStatus, newYorkToMs, usHolidays } from "@/lib/market/hours";
import { walkBook } from "@/lib/market/feeds";
import { breakevenPrice, evaluateOpenPosition, replayCandles } from "@/lib/position";
import { maxStopPct, sizeFastScalpPosition } from "@/lib/risk";
import type { Position, Side } from "@/lib/types";
import { signWebhook } from "@/lib/webhooks";

const cfg = DEFAULT_CONFIG;
const mon = { maxHoldMinutes: 60, takerFeeRate: 0.0005, trailAtrMult: 0.6, slippage: 0.0001 };
const T0 = Date.UTC(2027, 0, 12, 15, 0);
const pos = (side: Side = "long", over: Partial<Position> = {}): Position => {
  const d = side === "long" ? 1 : -1;
  return {
    id: "p", symbol: "BTC", side, qty: 2, initialQty: 2, entryPrice: 100, markPrice: 100, stopPrice: 100 - d, initialStop: 100 - d, tp1Price: 100 + d, tp2Price: 100 + 2 * d,
    bestPrice: 100, atr15m: 0.5, leverage: 20, margin: 10, initialMargin: 10, riskUsd: 2, grossPnl: 0, feesPaid: 0.1, fundingPaid: 0, partialTaken: false, conviction: 70, regime: "ranging",
    votes: [], fundingRate: 0, nextFundingAtMs: null, openedAtMs: T0, lastCheckedAtMs: T0, ...over,
  };
};
const bar = (t: number, o: number, h: number, l: number, c: number) => ({ t, o, h, l, c, v: 1 });

describe("sizing", () => {
  const size = (stop: number, conviction = 60, available = 6000, equity = 10_000) => sizeFastScalpPosition(equity, 100, stop, conviction, "long", cfg, available);
  it("scales leverage 20x to 30x with conviction", () => {
    const lev = (c: number) => { const r = size(99, c); return r.ok && r.size.leverage; };
    expect([lev(60), lev(80), lev(100)]).toEqual([20, 25, 30]);
  });
  it("widens a tight stop so round-trip fees stay within 20% of risk", () => {
    const r = size(99.9);
    if (!r.ok) throw new Error(r.reason);
    expect(r.size.effectiveStopPct).toBeCloseTo(0.005);
    expect(r.size.notional * cfg.takerFeeRate * 2).toBeLessThanOrEqual(r.size.riskUsd * 0.2 + 1e-9);
    expect(r.size.stopPrice).toBeCloseTo(99.5);
  });
  it("risks 6% when margin allows, and less when the portfolio cap bites", () => {
    const full = size(99), cut = size(99, 60, 1000);
    if (!full.ok || !cut.ok) throw new Error("expected sizes");
    expect(full.size.riskUsd).toBeCloseTo(600);
    expect(cut.size.margin).toBe(1000);
    expect(cut.size.riskUsd).toBeCloseTo(200);
    expect(cut.size.capped).toBe(true);
  });
  it("refuses when under $200 margin is left, or when $200 would break the risk limit", () => {
    expect(size(99, 60, 150).ok).toBe(false);
    expect(size(99, 60, 6000, 600).ok).toBe(false);
  });
  it("never places a stop beyond liquidation", () => {
    const wide = size(97, 100);
    if (!wide.ok) throw new Error(wide.reason);
    expect(wide.size.leverage).toBeLessThan(30);
    expect(wide.size.effectiveStopPct).toBeLessThanOrEqual(maxStopPct(wide.size.leverage));
    expect(size(90).ok).toBe(false);
  });
});

describe("position monitor", () => {
  it("banks half at TP1 and locks a breakeven that covers costs", () => {
    const d = evaluateOpenPosition(pos(), 101, T0 + 60_000, mon);
    expect(d.action).toBe("partial_close_50");
    const be = breakevenPrice(pos(), mon);
    expect(be).toBeGreaterThan(100);
    const net = be * (1 - mon.slippage) * (1 - 0.0005) - 100 * 1.0005;
    expect(net).toBeCloseTo(0, 8);
  });
  it("ratchets the trail on hold and never loosens it", () => {
    let p = pos("long", { partialTaken: true, stopPrice: 100.11, bestPrice: 101 });
    const up = evaluateOpenPosition(p, 101.5, T0 + 1, mon);
    if (up.action !== "hold") throw new Error("expected hold");
    expect(up.newStopPrice).toBeCloseTo(101.2);
    p = { ...p, stopPrice: up.newStopPrice, bestPrice: up.bestPrice };
    const dip = evaluateOpenPosition(p, 101.3, T0 + 2, mon);
    if (dip.action !== "hold") throw new Error("expected hold");
    expect(dip.newStopPrice).toBeCloseTo(101.2);
    expect(evaluateOpenPosition(p, 101.1, T0 + 3, mon)).toMatchObject({ action: "close_all", reason: "trailing_stop" });
  });
  it.each(["long", "short"] as const)("mirrors stop, TP2 and time exit for %s", (side) => {
    const d = side === "long" ? 1 : -1;
    expect(evaluateOpenPosition(pos(side), 100 - 1.1 * d, T0, mon)).toMatchObject({ reason: "stop_loss" });
    expect(evaluateOpenPosition(pos(side, { partialTaken: true, bestPrice: 100 + 1.9 * d, stopPrice: 100 + 1.5 * d }), 100 + 2 * d, T0, mon)).toMatchObject({ reason: "take_profit_2" });
    expect(evaluateOpenPosition(pos(side), 100, T0 + 3_600_000, mon)).toMatchObject({ reason: "time_exit" });
    expect(evaluateOpenPosition(pos(side), 100, T0 + 3_599_999, mon).action).toBe("hold");
  });
  it("catches a stop touched between scans, at the stop price", () => {
    const { events } = replayCandles(pos(), [bar(T0, 100, 100.2, 98.9, 100.1)], 60_000, mon);
    expect(events).toMatchObject([{ kind: "close", price: 99, reason: "stop_loss" }]);
  });
  it("fills a gap at the open, not the stop", () => {
    expect(replayCandles(pos(), [bar(T0, 97, 97.5, 96, 97)], 60_000, mon).events).toMatchObject([{ price: 97, reason: "stop_loss" }]);
  });
  it("assumes the stop came first when one candle holds both", () => {
    expect(replayCandles(pos(), [bar(T0, 100, 103, 98, 102)], 60_000, mon).events).toMatchObject([{ kind: "close", reason: "stop_loss" }]);
  });
  it("takes TP1 then TP2 in one strong candle", () => {
    expect(replayCandles(pos(), [bar(T0, 100, 103, 99.9, 102.9)], 60_000, mon).events.map((e) => [e.kind, e.price])).toEqual([["partial", 101], ["close", 102]]);
  });
});

describe("ledger", () => {
  it("balances through open, funding, partial and close, counting the entry fee once", () => {
    const { feesPaid: _f, grossPnl: _g, fundingPaid: _u, ...base } = pos();
    let cash = 10_000;
    const o = openLedger(base, 0.0005); cash += o.cashDelta;
    expect(o.entryFee).toBeCloseTo(0.1);
    const f = fundingLedger(o.position, 100, 0.0001); cash += f.cashDelta;
    const a = exitLedger(f.position, 0.5, 101, 0.0005, "take_profit_1"); cash += a.cashDelta;
    expect(a.position).toMatchObject({ qty: 1, margin: 5 });
    expect(reconcile(10_000, cash, [a.position], 0).ok).toBe(true);
    const b = exitLedger(a.position, 1, 102, 0.0005, "take_profit_2"); cash += b.cashDelta;
    const expected = 1 + 2 - 0.1 - 0.0505 - 0.051 - 0.02;
    expect(netSoFar(b.position)).toBeCloseTo(expected, 8);
    expect(cash).toBeCloseTo(10_000 + expected, 8);
    expect(equityOf(cash, [])).toBeCloseTo(cash);
  });
  it("cannot lose more than the posted margin on a gap", () => {
    const x = exitLedger(pos(), 1, 50, 0.0005, "stop_loss");
    expect(x.reason).toBe("liquidated");
    expect(x.cashDelta).toBeCloseTo(0);
    expect(x.legNet).toBeCloseTo(-10);
  });
});

describe("limits, weights, book", () => {
  it("rejects any setting past a hard limit", () => {
    for (const bad of [{ maxLeverage: 31 }, { riskPct: 0.07 }, { maxPortfolioMarginPct: 0.7 }, { maxOpenPositions: 4 }, { maxHoldMinutes: 61 }, { riskPct: "0.01" }, { riskPct: NaN }, { __proto__x: 1 }, { minLeverage: 25, maxLeverage: 22 }, null, []]) {
      expect(validateConfig(bad).ok).toBe(false);
    }
    expect(validateConfig({ riskPct: 0.02 }).ok).toBe(true);
  });
  it("holds weights at 1x until 20 scored calls, then 0.5x to 1.5x", () => {
    expect(dynamicWeight(19, 1, 0)).toBe(1);
    expect(dynamicWeight(20, 1, 0)).toBe(1.5);
    expect(dynamicWeight(20, 0, 0.5)).toBe(0.5);
    expect(dynamicWeight(50, 0.5, 0)).toBe(1);
  });
  it("walks the book and reports when it is too thin", () => {
    expect(walkBook([[100, 1], [101, 1]], 2)).toBeCloseTo(100.5);
    expect(walkBook([[100, 1]], 2)).toBeNull();
  });
  it("signs webhooks over timestamp and body", () => {
    expect(signWebhook("s", 1, "a")).not.toBe(signWebhook("s", 2, "a"));
    expect(signWebhook("s", 1, "a")).toMatch(/^t=1,v1=[0-9a-f]{64}$/);
  });
});

describe("calendar and market hours", () => {
  const ny = (d: string, t: string) => newYorkToMs(d, t);
  it("knows NYSE holidays and early closes", () => {
    const h = usHolidays(2027);
    expect([...h.closed.keys()].sort()).toEqual(["2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24"]);
    expect([...h.early.keys()]).toEqual(["2027-11-26"]);
    expect(usHolidays(2026).early.has("2026-12-24")).toBe(true);
    expect(usHolidays(2028).closed.has("2027-12-31")).toBe(false);
  });
  it("closes stocks at 13:00 on Christmas Eve and keeps crypto open", () => {
    expect(marketStatus("stock", ny("2026-12-24", "12:59")).open).toBe(true);
    expect(marketStatus("stock", ny("2026-12-24", "13:00"))).toMatchObject({ open: false, reason: "US market closed early: Christmas Eve" });
    expect(marketStatus("crypto", ny("2026-12-25", "13:00")).open).toBe(true);
  });
  it("handles futures and FX weeks", () => {
    expect(marketStatus("commodity", ny("2027-01-12", "17:30")).open).toBe(false);
    expect(marketStatus("commodity", ny("2027-01-10", "18:00")).open).toBe(true);
    expect(marketStatus("forex", ny("2027-01-15", "17:00")).open).toBe(false);
    expect(marketStatus("forex", ny("2027-01-10", "17:00")).open).toBe(true);
  });
  it("converts New York time across daylight saving", () => {
    expect(new Date(ny("2027-01-13", "08:30")).toISOString()).toBe("2027-01-13T13:30:00.000Z");
    expect(new Date(ny("2027-07-14", "08:30")).toISOString()).toBe("2027-07-14T12:30:00.000Z");
  });
  it("blocks entries around a release, takes an override, and falls back on bad JSON", () => {
    const now = ny("2027-01-13", "08:00");
    expect(activeBlackout(loadMacroCalendar(now, ""), now)?.kind).toBe("CPI");
    expect(activeBlackout(loadMacroCalendar(now, ""), ny("2027-01-13", "09:01"))).toBeNull();
    expect(loadMacroCalendar(now, '[{"kind":"NFP","date":"2027-03-01"}]')).toMatchObject({ source: "env", warning: null });
    for (const bad of ["{oops", "[]", '[{"kind":"CPI","date":"2027-02-30"}]', '[{"kind":"X","date":"2027-02-03"}]']) {
      const c = loadMacroCalendar(now, bad);
      expect(c.source).toBe("built-in");
      expect(c.warning).toContain("ignored");
    }
  });
});
