"use client";
import { Check, X } from "lucide-react";
import { useRef, useState } from "react";
import type { EngineConfig } from "@/lib/config";
import type { Dashboard } from "@/lib/state";
import { api } from "./api";
import { Button, dayTime, Empty, human, Note, Section } from "./ui";

interface Field { key: keyof EngineConfig; label: string; unit: string; scale?: number; step?: number }
const FIELDS: Field[] = [
  { key: "scanIntervalMinutes", label: "Scan every", unit: "min" }, { key: "riskPct", label: "Risk per trade", unit: "%", scale: 100, step: 0.1 },
  { key: "minLeverage", label: "Lowest leverage", unit: "x" }, { key: "maxLeverage", label: "Highest leverage", unit: "x" },
  { key: "minMarginUsd", label: "Smallest margin", unit: "$" }, { key: "maxPortfolioMarginPct", label: "Total margin cap", unit: "%", scale: 100 },
  { key: "maxOpenPositions", label: "Open positions", unit: "max" }, { key: "maxHoldMinutes", label: "Longest hold", unit: "min" },
  { key: "minConviction", label: "Lowest conviction", unit: "of 100" }, { key: "cooldownMinutes", label: "Cooldown per market", unit: "min" },
  { key: "stopAtrMult", label: "Stop distance", unit: "ATR", step: 0.1 }, { key: "trailAtrMult", label: "Trailing distance", unit: "ATR", step: 0.1 },
  { key: "tp1R", label: "First target", unit: "R", step: 0.1 }, { key: "tp2R", label: "Second target", unit: "R", step: 0.1 },
  { key: "dailyLossHaltPct", label: "Daily loss halt", unit: "%", scale: 100, step: 0.5 }, { key: "maxDrawdownHaltPct", label: "Drawdown halt", unit: "%", scale: 100, step: 0.5 },
  { key: "takerFeeRate", label: "Taker fee", unit: "%", scale: 100, step: 0.01 },
];
const show = (f: Field, v: number) => +(v * (f.scale ?? 1)).toFixed(4);

interface Pending { action: string; token: string; title: string; text: string; button: string; danger?: boolean; changes?: { key: keyof EngineConfig; from: number; to: number }[] }
const COPY: Record<string, Omit<Pending, "action" | "token">> = {
  update_config: { title: "Save these settings?", text: "They apply from the next scan. Open positions keep the size they have.", button: "Save settings" },
  kill_on: { title: "Stop trading now?", text: "Every open position closes at the current price, and nothing new opens until you resume.", button: "Stop trading", danger: true },
  kill_off: { title: "Resume trading?", text: "New paper trades can open from the next scan.", button: "Resume trading" },
  new_run: { title: "Start a new paper run?", text: "The balance goes back to $10,000 and the real-money requirements start from zero. Past trades stay in the log.", button: "Start new run", danger: true },
  approve_gate: { title: "Record your approval?", text: "This only records that you reviewed the results. The app keeps trading on paper.", button: "Record approval" },
};

export function SettingsTab({ d, refresh }: { d: Dashboard; refresh: () => Promise<void> }) {
  const [draft, setDraft] = useState<Partial<Record<keyof EngineConfig, string>>>({});
  const [pending, setPending] = useState<Pending | null>(null);
  const [message, setMessage] = useState<{ tone: "info" | "bad"; text: string } | null>(null);
  const [passcode, setPasscode] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const owner = d.owner === "owner";

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setMessage(null);
    try { await fn(); } catch (e) { setMessage({ tone: "bad", text: (e as Error).message }); }
    setBusy(false);
  };
  const prepare = (action: string, payload: object = {}) => run(async () => {
    const r = await api("/api/actions", { action, payload });
    setPending({ action, token: r.token, changes: r.changes, ...COPY[action] });
    dialog.current?.showModal();
  });
  const confirm = () => run(async () => {
    const p = pending!;
    dialog.current?.close();
    const r = await api("/api/actions", { token: p.token });
    if (p.action === "update_config") setDraft({});
    setMessage({ tone: "info", text: r.message });
    await refresh();
  });
  const review = () => {
    const patch: Record<string, number> = {};
    for (const f of FIELDS) if (draft[f.key] !== undefined && draft[f.key] !== "") patch[f.key] = +(Number(draft[f.key]) / (f.scale ?? 1)).toFixed(8);
    return prepare("update_config", patch);
  };
  const layers: [string, string][] = [
    ["App", "Per-request script nonces, same-origin checks on every write, request limits, and no secrets sent to the browser."],
    ["Trading", "Hard limits in code, a daily loss halt, the kill switch, and two steps for every sensitive change."],
    ["Audit", "Every change and blocked attempt goes to a log the database refuses to edit or delete."],
  ];
  const row = (ok: boolean, label: string, value?: string) => (
    <li key={label} className="flex items-start gap-3 py-2.5 text-[15px]">{ok ? <Check size={20} className="shrink-0 text-gain" aria-label="Met" /> : <X size={20} className="shrink-0 text-dim" aria-label="Not met" />}<span className="flex-1">{label}</span>{value && <span className="text-right text-dim">{value}</span>}</li>);

  return (
    <div className="space-y-4">
      {message && <div role="status"><Note tone={message.tone}>{message.text}</Note></div>}
      {d.owner === "github" && <Section title="Owner controls">
        <p className="mb-3 text-[15px] leading-relaxed text-dim">This site only shows results. To stop trading, change a setting or start a new run, open the workflow on GitHub, tap Run workflow, pick an action and type YES. Only you can run it, and the change shows here a few minutes later.</p>
        {d.repoUrl && <a href={`${d.repoUrl}/actions/workflows/scan.yml`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-xl bg-violet-deep px-4 text-[15px] font-semibold text-obsidian">Open controls on GitHub</a>}
      </Section>}
      {!owner && d.owner !== "github" && <Section title="Owner controls">
        {d.owner === "setup" ? <p className="text-[15px] leading-relaxed text-dim">Controls are locked until the server has an OWNER_PASSCODE of 10 characters or more.</p> : (
          <form onSubmit={(e) => { e.preventDefault(); run(async () => { await api("/api/session", { passcode }); setPasscode(""); await refresh(); }); }} className="flex flex-wrap items-end gap-3">
            <input type="text" name="username" autoComplete="username" value="owner" readOnly hidden />
            <label className="flex-1 basis-52 text-sm text-dim">Passcode<input type="password" autoComplete="current-password" required value={passcode} onChange={(e) => setPasscode(e.target.value)} className="mt-1 min-h-11 w-full rounded-lg bg-raised px-3 text-base text-ink" /></label>
            <Button type="submit" disabled={busy}>Unlock</Button>
          </form>)}
      </Section>}

      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <Section title="Kill switch" aside={<span className={`text-[15px] font-semibold ${d.killSwitch ? "text-loss" : "text-gain"}`}>{d.killSwitch ? "Trading stopped" : "Trading on"}</span>}>
          <p className="mb-4 text-[15px] leading-relaxed text-dim">{d.killSwitch ? "Nothing opens until you resume. Scans keep running so the agents stay scored." : "Closes every open position and blocks new ones until you resume."}</p>
          <Button kind={d.killSwitch ? "primary" : "danger"} className="w-full" disabled={!owner || busy} onClick={() => prepare(d.killSwitch ? "kill_off" : "kill_on")}>{d.killSwitch ? "Resume trading" : "Stop trading"}</Button>
        </Section>

        <Section title="Real-money gate" aside={<span className="text-[15px] font-semibold text-violet-soft">Paper only</span>}>
          <ul className="divide-y divide-line">{d.gate.checks.map((c) => row(c.pass, c.label, c.value))}{row(d.gate.approved, "Your approval")}</ul>
          <p className="mt-2 text-[15px] leading-relaxed text-dim">This app has no code for wallets or live orders. Meeting every line means the results are worth reviewing, nothing more.</p>
          {d.gate.criteriaMet && !d.gate.approved && <Button className="mt-3 w-full" disabled={!owner || busy} onClick={() => prepare("approve_gate")}>Record approval</Button>}
          <div className="mt-4 border-t border-line pt-4"><p className="mb-3 text-[15px] text-dim">Paper run {d.account.runNumber}{d.account.drawdownHalt ? " is stopped by the drawdown halt. A new run starts it again." : ". A failed line stays failed until a new run."}</p><Button kind="quiet" className="w-full" disabled={!owner || busy} onClick={() => prepare("new_run")}>Start new paper run</Button></div>
        </Section>
      </div>

      <Section title="Scan and risk">
        <div className="mb-4"><Note tone="warn">One full stop costs about {(d.worstCaseLossPct * 100).toFixed(1)}% of equity once fees and slippage are added. {Math.max(1, Math.ceil(d.config.dailyLossHaltPct / d.worstCaseLossPct))} in a day reach the {(d.config.dailyLossHaltPct * 100).toFixed(0)}% daily halt.</Note></div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3 lg:grid-cols-4">{FIELDS.map((f) => { const [lo, hi] = d.limits[f.key]; return (
          <label key={f.key} className="text-sm text-dim">{f.label}
            <span className="mt-1 flex min-h-11 items-center rounded-lg bg-raised pr-3 focus-within:outline-2 focus-within:outline-violet-soft"><input type="number" inputMode="decimal" disabled={!owner} step={f.step ?? 1} min={show(f, lo)} max={show(f, hi)} value={draft[f.key] ?? show(f, d.config[f.key])} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} className="min-h-11 w-full min-w-0 bg-transparent px-3 text-base font-medium text-ink outline-none" /><span className="shrink-0">{f.unit}</span></span>
            <span className="mt-1 block">{show(f, lo)} to {show(f, hi)}</span>
          </label>); })}</div>
        <Button className="mt-5 w-full sm:w-auto" disabled={!owner || busy || !Object.keys(draft).length} onClick={review}>Review changes</Button>
      </Section>

      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <Section title="Macro calendar" aside={<span className="text-sm text-dim">{d.macro.source === "env" ? "Your calendar" : "Official dates"}</span>}>
          {d.macro.warning && <div className="mb-3"><Note tone="warn">{d.macro.warning}</Note></div>}
          {d.macro.blackout && <div className="mb-3"><Note tone="warn">{d.macro.blackout.kind} release window. No new trades right now.</Note></div>}
          <ul className="divide-y divide-line">{d.macro.upcoming.map((e) => <li key={e.kind + e.atMs} className="flex justify-between py-2.5 text-[15px]"><span className="font-semibold">{e.kind}</span><span className="text-dim">{dayTime(e.atMs)}</span></li>)}</ul>
          <p className="mt-2 text-sm text-dim">New trades pause from 60 minutes before to 30 minutes after each release.</p>
        </Section>
        <Section title="Alerts" aside={<span className={`text-[15px] font-semibold ${d.webhook.configured ? "text-gain" : "text-dim"}`}>{d.webhook.configured ? "On" : "Off"}</span>}>
          <p className="text-[15px] leading-relaxed text-dim">{d.webhook.problem ?? (d.webhook.configured ? `Profitable closes are sent right away. The daily report goes out at 21:00, ${d.reportTimezone} time.` : "Set ALERT_WEBHOOK_URL and ALERT_WEBHOOK_SECRET on the server to get an alert for each profitable close and a daily report at 21:00.")}</p>
        </Section>
      </div>

      <Section title="Security">
        <dl className="space-y-3">{layers.map(([k, v]) => <div key={k} className="grid grid-cols-[4.5rem_1fr] gap-3 text-[15px] leading-relaxed"><dt className="font-semibold">{k}</dt><dd className="text-dim">{v}</dd></div>)}</dl>
        <h3 className="mt-5 mb-1 font-semibold">Audit log</h3>
        {d.audit === null ? <Empty>Unlock owner controls to read it.</Empty> : !d.audit.length ? <Empty>No events yet.</Empty> : <ul className="divide-y divide-line">{d.audit.map((a) => <li key={a.id} className="flex justify-between gap-3 py-2.5 text-[15px]"><div className="min-w-0"><p className="font-medium">{human(a.event)}</p><p className="break-words text-sm text-dim">{Object.entries(a.detail).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(", ") || a.actor}</p></div><div className="shrink-0 text-right"><p className={a.outcome === "blocked" ? "text-loss" : a.outcome === "allowed" ? "text-gain" : "text-dim"}>{human(a.outcome)}</p><p className="text-sm text-dim">{dayTime(a.at)}</p></div></li>)}</ul>}
        {owner && process.env.NODE_ENV === "production" && <Button kind="quiet" className="mt-4" onClick={() => run(async () => { await api("/api/session", {}, "DELETE"); await refresh(); })}>Lock owner controls</Button>}
      </Section>

      <dialog ref={dialog} aria-labelledby="confirm-title" className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl bg-slate-card p-5 text-ink">
        {pending && <>
          <h2 id="confirm-title" className="text-xl font-bold">{pending.title}</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-dim">{pending.text}</p>
          {pending.changes && <ul className="mt-3 divide-y divide-line">{pending.changes.map((c) => { const f = FIELDS.find((x) => x.key === c.key)!; return <li key={c.key} className="flex justify-between py-2 text-[15px]"><span>{f.label}</span><span className="font-semibold">{show(f, c.from)} to {show(f, c.to)} {f.unit}</span></li>; })}</ul>}
          <div className="mt-5 flex gap-3"><Button kind="quiet" className="flex-1" onClick={() => dialog.current?.close()}>Cancel</Button><Button kind={pending.danger ? "danger" : "primary"} className="flex-1" onClick={confirm}>{pending.button}</Button></div>
        </>}
      </dialog>
    </div>
  );
}
