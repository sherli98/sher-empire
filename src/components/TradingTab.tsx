"use client";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useMemo, useState } from "react";
import type { Dashboard } from "@/lib/state";
import { Chart } from "./Chart";
import { CouncilMeter } from "./CouncilMeter";
import { ago, dayTime, Empty, human, pct, price, Section, Segmented, sideTone, signedUsd, Spark, tone, usd } from "./ui";

type Sym = Dashboard["symbols"][number];
type SortKey = "conviction" | "change" | "symbol";

function Summary({ d }: { d: Dashboard }) {
  const a = d.account;
  const total = a.equity - a.start;
  const facts: [string, string, string?][] = [
    ["Cash", usd(a.cash)], ["Margin in use", usd(a.margin)], ["Open PnL", signedUsd(a.unrealized), tone(a.unrealized)], ["Today", signedUsd(a.dayPnl), tone(a.dayPnl)],
  ];
  return (
    <section className="rounded-2xl bg-slate-card p-4 sm:p-5">
      <div className="flex items-end justify-between gap-4">
        <div><h2 className="text-[15px] text-dim">Paper equity</h2><p className="mt-0.5 text-4xl font-bold tracking-tight">{usd(a.equity)}</p>
          <p className={`mt-1 text-[15px] font-medium ${tone(total)}`}>{signedUsd(total)} ({pct(total / a.start)}) since the start</p></div>
        <Spark values={a.history} width={110} height={52} className="mb-1 shrink-0" />
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-line pt-4 sm:grid-cols-4">
        {facts.map(([k, v, t]) => <div key={k}><dt className="text-sm text-dim">{k}</dt><dd className={`text-[17px] font-semibold ${t ?? ""}`}>{v}</dd></div>)}
      </dl>
    </section>
  );
}

function Funnel({ d }: { d: Dashboard }) {
  const [range, setRange] = useState<"latest" | "day">("latest");
  const rows = d.funnel[range], top = rows[0].count;
  return (
    <Section title="Pipeline" aside={<Segmented label="Pipeline period" options={[["latest", "Latest"], ["day", "24h"]] as const} value={range} onChange={setRange} />}>
      {top === 0 ? <Empty>No scan yet. The first one starts a few seconds after the server does.</Empty> : (
        <ol className="space-y-2">{rows.map((r, i) => (
          <li key={r.label} className="grid grid-cols-[6.5rem_1fr_3rem] items-center gap-3 text-[15px]">
            <span className="text-dim">{r.label}</span>
            <span className="flex justify-center"><span className={`h-5 rounded ${i === rows.length - 1 ? "bg-gain" : "bg-violet-deep"}`} style={{ width: `${Math.max(r.count ? 2 : 0.6, (r.count / top) * 100)}%`, opacity: i === rows.length - 1 ? 1 : 0.4 + i * 0.12 }} /></span>
            <span className="text-right font-semibold">{r.count}</span>
          </li>))}</ol>)}
    </Section>
  );
}

function Rankings({ d, selected, onSelect }: { d: Dashboard; selected: string; onSelect: (s: string) => void }) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "conviction", desc: true });
  const rows = useMemo(() => {
    const value = (s: Sym) => (sort.key === "conviction" ? (s.open ? s.council?.conviction ?? -1 : -2) : s.changePct ?? -Infinity);
    return [...d.symbols].sort((a, b) => (sort.key === "symbol" ? a.symbol.localeCompare(b.symbol) : value(a) - value(b) || b.symbol.localeCompare(a.symbol)) * (sort.desc ? -1 : 1));
  }, [d.symbols, sort]);
  const head = (key: SortKey, label: string, cls = "") => (
    <th scope="col" aria-sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : "none"} className={`p-0 font-medium ${cls}`}>
      <button type="button" className="inline-flex min-h-11 items-center gap-1" onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== "symbol" }))}>
        {label}{sort.key === key && (sort.desc ? <ArrowDown size={14} aria-hidden /> : <ArrowUp size={14} aria-hidden />)}
      </button></th>);
  return (
    <Section title="Rankings">
      <table className="w-full table-fixed text-[15px]">
        <thead className="text-left text-sm text-dim"><tr>{head("symbol", "Market", "w-[27%]")}<th scope="col" className="w-[15%] font-medium">8h</th>{head("change", "Price", "w-[27%] text-right")}{head("conviction", "Conviction", "w-[31%] text-right")}</tr></thead>
        <tbody>{rows.map((s) => (
          <tr key={s.symbol} className={`relative border-t border-line ${s.symbol === selected ? "bg-violet-deep/12" : ""}`}>
            <td className="py-2.5"><button type="button" className="text-left font-semibold after:absolute after:inset-0 after:content-['']" onClick={() => onSelect(s.symbol)}>{s.symbol}</button><span className="block truncate text-sm text-dim">{s.name}</span></td>
            <td><Spark values={s.spark ?? []} width={44} /></td>
            <td className="text-right">{s.price ? <><span className="block font-medium">{price(s.price, s.decimals)}</span><span className={`text-sm ${tone(s.changePct ?? 0)}`}>{pct(s.changePct ?? 0)}</span></> : <span className="text-dim">No price</span>}</td>
            <td className="text-right">{!s.open ? <span className="text-sm text-dim">Closed</span> : s.council ? <><span className="block font-semibold">{s.council.conviction.toFixed(0)}</span><span className={`text-sm ${sideTone(s.council.direction)}`}>{human(s.council.direction)}</span></> : <span className="text-sm text-dim">Waiting</span>}</td>
          </tr>))}</tbody>
      </table>
    </Section>
  );
}

function Positions({ d, onSelect }: { d: Dashboard; onSelect: (s: string) => void }) {
  return (
    <Section title="Open positions" aside={<span className="text-[15px] text-dim">{d.positions.length} of {d.config.maxOpenPositions}</span>}>
      {!d.positions.length && <Empty>Nothing open. A trade opens when at least 2 of 3 traders agree and every risk check passes.</Empty>}
      <ul className="divide-y divide-line">{d.positions.map((p) => {
        const dec = d.symbols.find((s) => s.symbol === p.symbol)!.decimals;
        const left = Math.max(0, Math.ceil(d.config.maxHoldMinutes - (d.now - p.openedAtMs) / 60_000));
        const facts: [string, string][] = [["Entry", price(p.entryPrice, dec)], ["Mark", price(p.markPrice, dec)], [p.partialTaken ? "Trailing stop" : "Stop", price(p.stopPrice, dec)], [p.partialTaken ? "TP2" : "TP1", price(p.partialTaken ? p.tp2Price : p.tp1Price, dec)], ["Margin", usd(p.margin, 0)], ["Time left", `${left} min`]];
        return (
          <li key={p.id} className="py-3 first:pt-0 last:pb-0">
            <div className="flex items-start justify-between gap-3">
              <div><button type="button" onClick={() => onSelect(p.symbol)} className="text-[17px] font-semibold underline decoration-line underline-offset-4">{p.symbol}</button><p className="text-[15px]"><span className={sideTone(p.side)}>{human(p.side)}</span> <span className="text-dim">{p.leverage}x{p.partialTaken ? ", half banked" : ""}</span></p></div>
              <div className="text-right"><p className={`text-[17px] font-semibold ${tone(p.netIfClosed)}`}>{signedUsd(p.netIfClosed)}</p><p className="text-sm text-dim">after fees so far</p></div>
            </div>
            <dl className="mt-3 grid grid-cols-3 gap-x-3 gap-y-2">{facts.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-sm text-dim">{k}</dt><dd className="truncate text-[15px] font-medium">{v}</dd></div>)}</dl>
          </li>);
      })}</ul>
    </Section>
  );
}

export function Executions({ d, limit }: { d: Dashboard; limit: number }) {
  const label = { open: "Opened", partial: "Half closed", close: "Closed" } as const;
  return d.executions.length ? (
    <ul className="divide-y divide-line">{d.executions.slice(0, limit).map((e) => (
      <li key={e.id} className="flex items-start justify-between gap-3 py-2.5 text-[15px]">
        <div className="min-w-0"><p><span className="font-semibold">{e.symbol}</span> <span className={sideTone(e.side)}>{e.side}</span> <span className="text-dim">{label[e.kind].toLowerCase()} at {price(e.price, d.symbols.find((s) => s.symbol === e.symbol)?.decimals ?? 2)}</span></p><p className="text-sm text-dim">{e.kind === "open" ? e.reason.replace(/^\w+ at/, "At") : human(e.reason)}, {dayTime(e.at)}</p></div>
        <p className={`shrink-0 font-semibold ${tone(e.net_pnl)}`}>{signedUsd(e.net_pnl)}</p>
      </li>))}</ul>
  ) : <Empty>No trades yet. Every fill will be listed here with its cost.</Empty>;
}

export function TradingTab({ d, selected, onSelect }: { d: Dashboard; selected: string; onSelect: (s: string) => void }) {
  const sym = d.symbols.find((s) => s.symbol === selected)!;
  const pick = (s: string) => { onSelect(s); document.getElementById("chart")?.scrollIntoView(); };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Summary d={d} />
      <Funnel d={d} />
      <Section title="Council" className="lg:row-span-1" aside={
        <select aria-label="Market shown in the council and chart" value={selected} onChange={(e) => onSelect(e.target.value)} className="min-h-10 rounded-lg bg-raised px-3 text-base font-semibold">
          {d.symbols.map((s) => <option key={s.symbol}>{s.symbol}</option>)}</select>}>
        {sym.council && sym.open ? <>
          <CouncilMeter votes={sym.council.votes} direction={sym.council.direction} conviction={sym.council.conviction} />
          <p className="mt-2 text-center text-[15px] text-dim">{sym.council.tradersFor} of 3 traders agree. {sym.reason}.</p>
          <p className="mt-1 text-center text-sm text-dim">Bars point out for long and in for short.</p>
        </> : <Empty>{sym.open ? sym.reason ?? "Waiting for the first scan." : `${sym.status}. The council votes again when it opens.`}</Empty>}
      </Section>
      <Positions d={d} onSelect={pick} />
      <div className="lg:col-span-2"><Rankings d={d} selected={selected} onSelect={pick} /></div>
      <Section id="chart" title={`${sym.name} chart`} className="lg:col-span-2" aside={sym.updatedAt ? <span className="text-sm text-dim">Scanned {ago(sym.updatedAt, d.now)}</span> : undefined}><Chart sym={sym} position={d.positions.find((p) => p.symbol === selected)} /></Section>
      <Section title="Executed trades" className="lg:col-span-2"><Executions d={d} limit={12} /></Section>
    </div>
  );
}
