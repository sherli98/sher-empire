"use client";
import { AGENTS } from "@/lib/agents/roster";
import type { Dashboard } from "@/lib/state";
import { human, sideTone } from "./ui";

export function AgentsTab({ d, selected, onSelect }: { d: Dashboard; selected: string; onSelect: (s: string) => void }) {
  const sym = d.symbols.find((s) => s.symbol === selected)!;
  const votes = new Map((sym.open ? sym.council?.votes ?? [] : []).map((v) => [v.agent, v]));
  const row = (a: (typeof AGENTS)[number]) => {
    const v = votes.get(a.name), score = d.agents.find((x) => x.agent === a.name)!;
    return (
      <li key={a.name} className="py-3.5">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-[17px] font-semibold">{a.name} <span className="text-[15px] font-normal text-dim">{a.specialty}</span></h3>
          <span className={`shrink-0 text-[15px] font-semibold ${sideTone(v?.direction ?? "flat")}`}>{v ? human(v.direction) : "Idle"}</span>
        </div>
        <p className="mt-1 text-[15px] leading-snug">{v?.reasoning ?? `Watches: ${a.watches}`}</p>
        <div className="mt-2.5 grid grid-cols-[1fr_auto] items-center gap-4">
          <div className="relative h-1.5 rounded-full bg-raised" aria-hidden>
            <span className="absolute top-[-3px] left-1/2 h-3 w-px bg-dim" />
            {v && v.score !== 0 && <span className={`absolute h-full rounded-full ${v.score > 0 ? "bg-gain" : "bg-loss"}`} style={{ width: `${Math.abs(v.score) * 50}%`, left: v.score > 0 ? "50%" : `${50 - Math.abs(v.score) * 50}%` }} />}
          </div>
          <span className="text-sm text-dim">Weight <b className="font-semibold text-ink">{score.weight.toFixed(2)}x</b>{score.scored < 20 ? `, ${score.scored} of 20 scored` : ""}</span>
        </div>
      </li>);
  };
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <p className="max-w-prose text-[15px] leading-relaxed text-dim">Each agent reads the same market its own way. Weights move between 0.5x and 1.5x after 20 scored calls and never bypass a risk check.</p>
        <select aria-label="Market the agents are reading" value={selected} onChange={(e) => onSelect(e.target.value)} className="min-h-11 rounded-lg bg-raised px-3 text-base font-semibold">{d.symbols.map((s) => <option key={s.symbol}>{s.symbol}</option>)}</select>
      </div>
      {!votes.size && <p className="text-[15px] text-violet-soft">{sym.open ? sym.reason ?? "Waiting for the first scan." : `${sym.status}.`} Pick another market to see live votes.</p>}
      <div className="grid gap-4 lg:grid-cols-[2fr_1fr] lg:items-start">
        <section className="rounded-2xl bg-slate-card px-4 pt-4 pb-1 sm:px-5"><h2 className="text-[17px] font-semibold text-violet-soft">9 analysts</h2><ul className="divide-y divide-line">{AGENTS.filter((a) => a.role === "analyst").map(row)}</ul></section>
        <section className="rounded-2xl bg-slate-card px-4 pt-4 pb-1 sm:px-5"><h2 className="text-[17px] font-semibold text-violet-soft">3 traders</h2><ul className="divide-y divide-line">{AGENTS.filter((a) => a.role === "trader").map(row)}</ul></section>
      </div>
    </div>
  );
}
