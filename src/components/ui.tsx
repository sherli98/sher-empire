"use client";
import type { ReactNode } from "react";

export const usd = (x: number, digits = 2) => `${x < 0 ? "-" : ""}$${Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
export const signedUsd = (x: number, digits = 2) => (x > 0 ? "+" : "") + usd(x, digits);
export const pct = (x: number, digits = 2) => `${x > 0 ? "+" : ""}${(x * 100).toFixed(digits)}%`;
export const price = (x: number, decimals: number) => x.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
export const tone = (x: number) => (x > 0 ? "text-gain" : x < 0 ? "text-loss" : "text-dim");
export const sideTone = (s: string) => (s === "long" ? "text-gain" : s === "short" ? "text-loss" : "text-dim");
export const human = (s: string) => { const t = s.replaceAll("_", " "); return t[0].toUpperCase() + t.slice(1); };
export const clockTime = (t: number | string) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
export const dayTime = (t: number | string) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export function ago(ms: number, now: number) {
  const m = Math.max(0, Math.round((now - ms) / 60_000));
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
}

export function Section({ title, aside, children, id, className = "" }: { title: string; aside?: ReactNode; children: ReactNode; id?: string; className?: string }) {
  return (
    <section id={id} className={`min-w-0 rounded-2xl bg-slate-card p-4 sm:p-5 ${className}`}>
      <div className="mb-3 flex min-h-8 items-center justify-between gap-3"><h2 className="text-[17px] font-semibold">{title}</h2>{aside}</div>
      {children}
    </section>
  );
}
export const Empty = ({ children }: { children: ReactNode }) => <p className="py-4 text-[15px] leading-relaxed text-dim">{children}</p>;

export function Segmented<T extends string>({ options, value, onChange, label }: { options: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex rounded-lg bg-raised p-0.5">
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}
          className={`min-h-9 rounded-md px-3 text-sm font-medium ${v === value ? "bg-violet-deep/30 text-ink" : "text-dim"}`}>{text}</button>
      ))}
    </div>
  );
}

export function Spark({ values, width = 72, height = 24, className = "", stroke }: { values: number[]; width?: number; height?: number; className?: string; stroke?: string }) {
  if (values.length < 2) return <svg width={width} height={height} aria-hidden className={className} />;
  const lo = Math.min(...values), span = Math.max(...values) - lo || 1;
  const points = values.map((v, i) => `${((i / (values.length - 1)) * width).toFixed(1)},${(height - 2 - ((v - lo) / span) * (height - 4)).toFixed(1)}`).join(" ");
  const color = stroke ?? (values[values.length - 1] >= values[0] ? "var(--color-gain)" : "var(--color-loss)");
  return <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} preserveAspectRatio="none" aria-hidden className={className}><polyline points={points} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" /></svg>;
}

export const Button = ({ kind = "primary", className = "", ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "primary" | "quiet" | "danger" }) => (
  <button type="button" {...p} className={`min-h-11 rounded-xl px-4 text-[15px] font-semibold ${kind === "primary" ? "bg-violet-deep text-obsidian" : kind === "danger" ? "bg-loss text-obsidian" : "bg-raised text-ink"} ${className}`} />
);
export const Note = ({ tone: t = "info", children }: { tone?: "info" | "warn" | "bad"; children: ReactNode }) => (
  <p role={t === "bad" ? "alert" : undefined} className={`rounded-xl px-4 py-3 text-[15px] leading-snug ${t === "warn" ? "bg-warn/12 text-warn" : t === "bad" ? "bg-loss/12 text-loss" : "bg-violet-deep/12 text-violet-soft"}`}>{children}</p>
);
