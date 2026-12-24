"use client";
import type { AgentVote } from "@/lib/types";
import { sideTone } from "./ui";

const CX = 180, CY = 178, BASE = 70, REACH = 28;
const short = (n: string) => (n === "Sung Jinwoo" ? "Jinwoo" : n);

/** Twelve seats on a half ring. A bar grows outward for long, inward for short, by score times weight. */
export function CouncilMeter({ votes, direction, conviction }: { votes: AgentVote[]; direction: string; conviction: number }) {
  // Analysts take 9 seats, a gap, then the 3 traders.
  const seats = votes.map((v, i) => ({ v, a: Math.PI - ((i + (i > 8 ? 1.1 : 0.1)) / 12.2) * Math.PI }));
  const at = (a: number, r: number) => [CX + Math.cos(a) * r, CY - Math.sin(a) * r] as const;
  const summary = votes.map((v) => `${v.agent} ${v.direction}`).join(", ");
  const from = at(seats[0].a, BASE), mid = at(seats[8].a, BASE), t0 = at(seats[9].a, BASE), t1 = at(seats[11].a, BASE);
  return (
    <svg viewBox="0 0 360 192" className="mx-auto block w-full max-w-md" role="img" aria-label={`Council is ${direction}, conviction ${conviction.toFixed(0)}. ${summary}`}>
      <g fill="none" stroke="var(--color-line)" strokeWidth="1.5">
        <path d={`M${from} A${BASE} ${BASE} 0 0 1 ${mid}`} /><path d={`M${t0} A${BASE} ${BASE} 0 0 1 ${t1}`} />
      </g>
      {seats.map(({ v, a }) => {
        const size = Math.min(1, Math.abs(v.score) * v.weight) * REACH;
        const [x1, y1] = at(a, BASE), [x2, y2] = at(a, BASE + (v.score >= 0 ? size : -size));
        const [tx, ty] = at(a, BASE + REACH + 9);
        const left = a > Math.PI / 2, deg = (-a * 180) / Math.PI + (left ? 180 : 0);
        const color = v.direction === "long" ? "var(--color-gain)" : v.direction === "short" ? "var(--color-loss)" : "var(--color-dim)";
        return (
          <g key={v.agent}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth="9" strokeLinecap="round" />
            {size < 1 && <circle cx={x1} cy={y1} r="3" fill="var(--color-dim)" />}
            <text x={tx} y={ty} transform={`rotate(${deg} ${tx} ${ty})`} textAnchor={left ? "end" : "start"} dominantBaseline="central" fontSize="11.5" fontWeight={v.role === "trader" ? 700 : 450} fill={v.role === "trader" ? "var(--color-violet-soft)" : "var(--color-dim)"}>{short(v.agent)}</text>
          </g>
        );
      })}
      <text x={CX} y={CY - 13} textAnchor="middle" fontSize="30" fontWeight="700" className={sideTone(direction)} fill="currentColor">{conviction.toFixed(0)}</text>
      <text x={CX} y={CY + 6} textAnchor="middle" fontSize="13" fontWeight="600" className={sideTone(direction)} fill="currentColor">{direction === "flat" ? "No side" : direction === "long" ? "Long" : "Short"}</text>
    </svg>
  );
}
