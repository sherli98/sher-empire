"use client";
import { useEffect, useState } from "react";
import type { Candle } from "@/lib/types";
import type { Dashboard } from "@/lib/state";
import { api } from "./api";
import { clockTime, price } from "./ui";

type Sym = Dashboard["symbols"][number];

function FuturesCandles({ sym, position }: { sym: Sym; position?: Dashboard["positions"][number] }) {
  const [candles, setCandles] = useState<Candle[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setCandles(null); setError(null);
    const load = () => api<{ candles: Candle[] }>(`/api/candles?symbol=${sym.symbol}`).then((d) => { if (live) { setCandles(d.candles); setError(null); } }, (e) => { if (live) setError(e.message); });
    load();
    const id = setInterval(load, 30_000);
    return () => { live = false; clearInterval(id); };
  }, [sym.symbol]);
  if (!candles?.length) return <p className="grid h-80 place-items-center text-dim">{error ?? "Loading candles"}</p>;
  const W = 360, H = 300, R = 58, B = 20, step = (W - R) / candles.length;
  const levels = position ? [["Entry", position.entryPrice, "var(--color-violet-soft)"], ["Stop", position.stopPrice, "var(--color-loss)"], ["TP2", position.tp2Price, "var(--color-gain)"]] as const : [];
  const all = [...candles.flatMap((c) => [c.h, c.l]), ...levels.map((l) => l[1])];
  const lo = Math.min(...all), hi = Math.max(...all), pad = (hi - lo) * 0.05 || 1;
  const y = (p: number) => ((hi + pad - p) / (hi - lo + 2 * pad)) * (H - B);
  const last = candles[candles.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label={`${sym.name} 5-minute futures candles, last ${price(last.c, sym.decimals)}`}>
      {[0.1, 0.37, 0.63, 0.9].map((f) => { const p = hi - (hi - lo) * f; return <g key={f}><line x1="0" x2={W - R} y1={y(p)} y2={y(p)} stroke="var(--color-line)" strokeWidth=".6" /><text x={W - R + 6} y={y(p) + 3.5} fontSize="10.5" fill="var(--color-dim)">{price(p, sym.decimals)}</text></g>; })}
      {candles.map((c, i) => {
        const x = i * step + step / 2, up = c.c >= c.o, color = up ? "var(--color-gain)" : "var(--color-loss)";
        return <g key={c.t} stroke={color} fill={color}><line x1={x} x2={x} y1={y(c.h)} y2={y(c.l)} strokeWidth=".8" /><rect x={x - step * 0.35} width={step * 0.7} y={y(Math.max(c.o, c.c))} height={Math.max(0.8, Math.abs(y(c.o) - y(c.c)))} stroke="none" /></g>;
      })}
      {levels.map(([name, p, color]) => <g key={name}><line x1="0" x2={W - R} y1={y(p)} y2={y(p)} stroke={color} strokeDasharray="4 3" /><text x="3" y={y(p) - 4} fontSize="10.5" fill={color}>{name}</text></g>)}
      <rect x={W - R + 2} y={y(last.c) - 8} width={R - 2} height="16" rx="3" fill="var(--color-violet-deep)" /><text x={W - R + 6} y={y(last.c) + 3.8} fontSize="10.5" fontWeight="700" fill="var(--color-obsidian)">{price(last.c, sym.decimals)}</text>
      {[0, 0.33, 0.66].map((f) => { const i = Math.floor(f * candles.length); return <text key={f} x={i * step + 2} y={H - 5} fontSize="10.5" fill="var(--color-dim)">{clockTime(candles[i].t)}</text>; })}
    </svg>
  );
}

const Frame = ({ src, title, height }: { src: string; title: string; height: number }) => (
  <iframe key={src} src={src} title={title} height={height} loading="lazy" referrerPolicy="origin" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" style={{ colorScheme: "normal" }} className="block w-full rounded-lg border-0 bg-raised" />
);

export function Chart({ sym, position }: { sym: Sym; position?: Dashboard["positions"][number] }) {
  const chart = `https://s.tradingview.com/widgetembed/?${new URLSearchParams({ symbol: sym.tradingView, interval: "5", theme: "dark", style: "1", hidesidetoolbar: "1", symboledit: "0", saveimage: "0", locale: "en" })}`;
  const ta = `https://www.tradingview-widget.com/embed-widget/technical-analysis/?locale=en#${encodeURIComponent(JSON.stringify({ interval: "5m", width: "100%", height: "100%", isTransparent: false, symbol: sym.tradingView, showIntervalTabs: true, displayMode: "single", colorTheme: "dark" }))}`;
  return (
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      <div className="min-w-0">
        {sym.cls === "commodity" ? <FuturesCandles sym={sym} position={position} /> : <Frame src={chart} title={`${sym.name} live chart by TradingView`} height={380} />}
        {sym.cls === "commodity" && <p className="mt-2 text-sm text-dim">Yahoo futures candles, the same prices trades fill at. They run about 10 minutes behind the exchange.</p>}
      </div>
      <div className="min-w-0">
        <Frame src={ta} title={`${sym.name} technical analysis by TradingView`} height={380} />
        <a className="mt-2 inline-flex min-h-11 items-center text-[15px] font-medium text-violet-soft underline underline-offset-4" href={`https://www.tradingview.com/chart/?symbol=${encodeURIComponent(sym.tradingView)}`} target="_blank" rel="noopener noreferrer">Open {sym.symbol} on TradingView</a>
      </div>
    </div>
  );
}
