"use client";
import { useState } from "react";
import type { Dashboard, Scorecards } from "@/lib/state";
import { api, STATIC_SITE, usePoll } from "./api";
import { Button, dayTime, Empty, human, Note, pct, Section, signedUsd, Spark, tone, usd } from "./ui";

export function ScorecardsTab({ d }: { d: Dashboard }) {
  const { data, error, refresh } = usePoll<Scorecards>("/api/scorecards", 60_000);
  const [form, setForm] = useState({ symbol: "BTC", days: 7 });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async () => {
    setBusy(true); setProblem(null);
    try { await api("/api/backtest", form); await refresh(); } catch (e) { setProblem((e as Error).message); }
    setBusy(false);
  };
  const field = "min-h-11 w-full rounded-lg bg-raised px-3 text-base";
  return (
    <div className="space-y-4">
      {error && <Note tone="bad">{error}</Note>}
      <Section title="Agent scores">
        <p className="mb-2 max-w-prose text-[15px] leading-relaxed text-dim">Calls are checked against the price 4 hours later. Calibration error is the gap between how sure an agent was and how often it was right, so lower is better.</p>
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0" tabIndex={0} role="region" aria-label="Agent scores table">
          <table className="w-full min-w-[540px] text-[15px]">
            <thead className="text-right text-sm text-dim"><tr><th scope="col" className="sticky left-0 bg-slate-card py-2 text-left font-medium">Agent</th>{["Right", "Scored", "Calibration", "R added", "Weight"].map((h) => <th key={h} scope="col" className="pl-4 font-medium">{h}</th>)}</tr></thead>
            <tbody className="text-right">{(data?.agents ?? d.agents).map((a) => (
              <tr key={a.agent} className="border-t border-line"><th scope="row" className="sticky left-0 bg-slate-card py-2.5 text-left font-semibold">{a.agent}</th>
                <td>{a.accuracy === null ? <span className="text-dim">None yet</span> : `${(a.accuracy * 100).toFixed(0)}%`}</td><td>{a.scored}</td><td>{a.calibrationError === null ? <span className="text-dim">None yet</span> : `${(a.calibrationError * 100).toFixed(0)} pts`}</td>
                <td className={tone(Math.round(a.rContribution * 100))}>{a.rContribution >= 0 ? "+" : ""}{a.rContribution.toFixed(2)}</td><td className="font-semibold">{a.weight.toFixed(2)}x</td></tr>))}</tbody>
          </table>
        </div>
        {data && (() => { const l = data.agents.find((a) => a.agent === "Levi")!; return <p className="mt-3 text-[15px] text-dim">{l.vetoValue === null ? "Levi's veto value appears once a vetoed trade is 4 hours old." : <>Levi&apos;s {l.vetoes} scored veto{l.vetoes > 1 ? "es" : ""} {l.vetoValue >= 0 ? "saved" : "cost"} <b className={tone(l.vetoValue)}>{Math.abs(l.vetoValue).toFixed(1)}R</b>.</>}</p>; })()}
      </Section>

      <Section title="Backtest">
        <p className="mb-3 max-w-prose text-[15px] leading-relaxed text-dim">Runs the same council, sizing, exits and costs over past 5-minute candles, starting from $10,000.</p>
        {STATIC_SITE ? <p className="text-[15px] text-violet-soft">To run one, open Controls and pick the backtest action.</p> : <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <label className="text-sm text-dim">Market<select className={`${field} mt-1 text-ink`} value={form.symbol} onChange={(e) => setForm({ ...form, symbol: e.target.value })}>{d.symbols.map((s) => <option key={s.symbol}>{s.symbol}</option>)}</select></label>
          <label className="text-sm text-dim">Period<select className={`${field} mt-1 text-ink`} value={form.days} onChange={(e) => setForm({ ...form, days: +e.target.value })}>{[3, 7, 14].map((n) => <option key={n} value={n}>{n} days</option>)}</select></label>
          <Button className="col-span-2 self-end sm:col-span-1" disabled={busy} onClick={run}>{busy ? "Running backtest" : "Run backtest"}</Button>
        </div>}
        {problem && <div className="mt-3"><Note tone="bad">{problem}</Note></div>}
        <ul className="mt-4 divide-y divide-line">{data?.backtests.map((b) => { const r = b.result, s = r.stats, net = r.endEquity - r.startEquity; return (
          <li key={b.id} className="py-3">
            <div className="flex items-start justify-between gap-3"><div><p className="text-[17px] font-semibold">{b.symbol}, {b.days} days</p><p className={`font-semibold ${tone(net)}`}>{signedUsd(net)} ({pct(net / r.startEquity, 1)})</p></div><Spark values={r.equity} width={120} height={40} /></div>
            <p className="mt-1.5 text-sm leading-relaxed text-dim">{s.trades} trades, {(s.winRate * 100).toFixed(0)}% won, profit factor {s.profitFactor === null ? "undefined (no losses)" : s.profitFactor.toFixed(2)}, max drawdown {(r.maxDrawdown * 100).toFixed(1)}%, {usd(s.fees, 0)} in fees. Holding {b.symbol} without leverage: {pct(r.buyHoldPct, 1)}. {r.notes.join(" ")}</p>
          </li>); })}</ul>
      </Section>

      <Section title="Lessons">
        {!!data?.candidates.length && <div className="mb-4 rounded-xl bg-warn/10 p-4"><h3 className="font-semibold text-warn">Candidate rule changes</h3><p className="mt-1 text-[15px] text-dim">The same loss happened 3 times or more. Nothing changes unless you change it in Settings.</p><ul className="mt-2 space-y-1 text-[15px]">{data.candidates.map((c) => <li key={c.pattern}>{human(c.pattern)}, {c.repeats} times</li>)}</ul></div>}
        {!data?.lessons.length ? <Empty>Each closed trade leaves one lesson here.</Empty> : <ul className="divide-y divide-line">{data.lessons.map((l) => <li key={l.id} className="py-3 text-[15px] leading-relaxed">{l.lesson}<span className="block text-sm text-dim">{dayTime(l.created_at)}{l.repeats > 1 ? `, seen ${l.repeats} times` : ""}</span></li>)}</ul>}
      </Section>
    </div>
  );
}
