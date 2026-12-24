"use client";
import { Banknote, ClipboardCheck, RefreshCw, ScrollText, SlidersHorizontal, Users } from "lucide-react";
import { useState } from "react";
import type { Dashboard } from "@/lib/state";
import { AgentsTab } from "./AgentsTab";
import { api, STATIC_SITE, usePoll } from "./api";
import { ScanLogTab } from "./ScanLogTab";
import { ScorecardsTab } from "./ScorecardsTab";
import { SettingsTab } from "./SettingsTab";
import { TradingTab } from "./TradingTab";
import { ago, Note } from "./ui";

const TABS = [["trading", "Trading", Banknote], ["agents", "Agents", Users], ["log", "Scan Log", ScrollText], ["scores", "Scorecards", ClipboardCheck], ["settings", "Settings", SlidersHorizontal]] as const;
type Tab = (typeof TABS)[number][0];

export function App() {
  const { data: d, error, refresh } = usePoll<Dashboard>("/api/state", 15_000);
  const [tab, setTab] = useState<Tab>("trading");
  const [selected, setSelected] = useState("BTC");
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState<{ tone: "info" | "bad"; text: string } | null>(null);
  const scan = async () => {
    setScanning(true); setNotice(null);
    try { const r = await api("/api/scan", {}); setNotice({ tone: "info", text: r.message }); await refresh(); }
    catch (e) { setNotice({ tone: "bad", text: (e as Error).message }); }
    setScanning(false);
  };
  const go = (t: Tab) => { setTab(t); setNotice(null); window.scrollTo({ top: 0, behavior: "instant" }); };
  const overdue = d?.scan && d.now - d.scan.startedAt > (STATIC_SITE ? d.config.scanIntervalMinutes + 60 : d.config.scanIntervalMinutes * 2 + 1) * 60_000;
  return (
    <>
      <header className="sticky top-0 z-20 border-b border-line bg-obsidian pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4">
          <div><h1 className="text-lg leading-tight font-bold">Sher Empire</h1><p className="text-sm leading-tight text-dim">{d ? `Paper trading, ${d.scan ? `scanned ${ago(d.scan.startedAt, d.now)}` : "no scan yet"}` : "Paper trading"}</p></div>
          {STATIC_SITE ? d?.repoUrl && <a href={`${d.repoUrl}/actions/workflows/scan.yml`} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center gap-2 rounded-xl bg-raised px-3.5 text-[15px] font-semibold text-violet-soft"><SlidersHorizontal size={17} aria-hidden />Controls</a> :
          <button type="button" onClick={scan} disabled={scanning || !d} className="flex min-h-11 items-center gap-2 rounded-xl bg-raised px-3.5 text-[15px] font-semibold text-violet-soft"><RefreshCw size={17} aria-hidden className={scanning ? "motion-safe:animate-spin" : ""} />{scanning ? "Scanning" : "Scan now"}</button>}
        </div>
      </header>
      <main className="mx-auto max-w-6xl space-y-4 px-4 pt-4 pb-[calc(6rem+env(safe-area-inset-bottom))]">
        {error && <Note tone="bad">{error}</Note>}
        {notice && <div role="status"><Note tone={notice.tone}>{notice.text}</Note></div>}
        {d?.simulatedFeed && <Note tone="warn">Prices come from the local test feed. They are made up.</Note>}
        {d?.killSwitch && tab !== "settings" && <Note tone="bad">The kill switch is on. Nothing new will open.</Note>}
        {d?.account.halted && <Note tone="warn">The daily loss halt is active. New trades start again tomorrow.</Note>}
        {d?.account.drawdownHalt && <Note tone="warn">The drawdown halt is active. Start a new paper run in Settings to trade again.</Note>}
        {overdue && <Note tone="warn">Scans have stopped arriving. {STATIC_SITE ? "Open Controls and check that the workflow is enabled." : "Check that the server or your scheduler is running."}</Note>}
        {d?.scan?.warnings.map((w) => <Note key={w} tone="warn">{w}</Note>)}
        {!d ? !error && <p className="py-20 text-center text-dim">Loading your paper account</p> :
          tab === "trading" ? <TradingTab d={d} selected={selected} onSelect={setSelected} /> : tab === "agents" ? <AgentsTab d={d} selected={selected} onSelect={setSelected} /> :
          tab === "log" ? <ScanLogTab d={d} /> : tab === "scores" ? <ScorecardsTab d={d} /> : <SettingsTab d={d} refresh={refresh} />}
      </main>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-slate-card pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto grid max-w-xl grid-cols-5">{TABS.map(([id, label, Icon]) => (
          <button key={id} type="button" aria-current={tab === id ? "page" : undefined} onClick={() => go(id)} className={`flex min-h-[3.75rem] flex-col items-center justify-center gap-1 text-xs font-medium ${tab === id ? "text-violet-soft" : "text-dim"}`}><Icon size={22} strokeWidth={tab === id ? 2.4 : 1.8} aria-hidden />{label}</button>))}</div>
      </nav>
    </>
  );
}
