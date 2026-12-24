"use client";
import { useState } from "react";
import type { Dashboard, Logs } from "@/lib/state";
import { usePoll } from "./api";
import { clockTime, dayTime, Empty, human, Note, price, Section, Segmented, sideTone, signedUsd, tone, usd } from "./ui";

export function ScanLogTab({ d }: { d: Dashboard }) {
  const [view, setView] = useState<"signals" | "trades">("signals");
  const [symbol, setSymbol] = useState("All");
  const { data, error } = usePoll<Logs>("/api/logs", 30_000);
  const dec = (s: string) => d.symbols.find((x) => x.symbol === s)?.decimals ?? 2;
  const match = (r: { symbol: string }) => symbol === "All" || r.symbol === symbol;
  const signals = data?.signals.filter(match) ?? [], trades = data?.trades.filter(match) ?? [];
  const groups = new Map<string, typeof signals>();
  for (const s of signals) groups.set(s.at, [...(groups.get(s.at) ?? []), s]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented label="Log" options={[["signals", "Signals"], ["trades", "Executed trades"]] as const} value={view} onChange={setView} />
        <select aria-label="Filter by market" value={symbol} onChange={(e) => setSymbol(e.target.value)} className="min-h-10 rounded-lg bg-raised px-3 text-base font-medium"><option value="All">All markets</option>{d.symbols.map((s) => <option key={s.symbol}>{s.symbol}</option>)}</select>
      </div>
      {error && <Note tone="bad">{error}</Note>}
      {!data ? !error && <Empty>Loading the log</Empty> : view === "signals" ? (
        !signals.length ? <Empty>No signals logged yet.</Empty> : [...groups].map(([at, rows]) => (
          <Section key={at} title={`Scan at ${clockTime(at)}`} aside={<span className="text-sm text-dim">{rows.filter((r) => r.outcome === "opened").length} opened</span>}>
            <ul className="divide-y divide-line">{rows.map((r) => (
              <li key={r.id} className="grid grid-cols-[4.75rem_1fr_auto] gap-3 py-2 text-[15px]">
                <span className="font-semibold">{r.symbol}</span>
                <span className={r.outcome === "opened" ? "text-gain" : r.outcome === "vetoed" ? "text-warn" : "text-dim"}>{r.reason}</span>
                <span className={`text-right ${sideTone(r.direction)}`}>{r.stage > 1 ? `${human(r.direction)} ${r.conviction.toFixed(0)}` : ""}</span>
              </li>))}</ul>
          </Section>))
      ) : (
        <Section title="Closed trades" aside={<span className="text-sm text-dim">{trades.length} shown</span>}>
          {!trades.length ? <Empty>No closed trades yet.</Empty> : <ul className="divide-y divide-line">{trades.map((t) => (
            <li key={t.id} className="py-3 text-[15px]">
              <div className="flex justify-between gap-3"><p><span className="font-semibold">{t.symbol}</span> <span className={sideTone(t.side)}>{t.side}</span> <span className="text-dim">{t.leverage}x</span></p><p className={`font-semibold ${tone(t.net_pnl)}`}>{signedUsd(t.net_pnl)} ({t.r_multiple >= 0 ? "+" : ""}{t.r_multiple.toFixed(2)}R)</p></div>
              <p className="mt-0.5 text-sm leading-relaxed text-dim">{price(t.entry_price, dec(t.symbol))} to {price(t.exit_price, dec(t.symbol))}, {human(t.reason).toLowerCase()}, {dayTime(t.closed_at)}. Gross {signedUsd(t.gross_pnl)}, fees {usd(t.fees)}, funding {usd(t.funding)}.</p>
            </li>))}</ul>}
        </Section>)}
    </div>
  );
}
