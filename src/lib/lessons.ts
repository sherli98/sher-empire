import type { Position } from "./types";

export const REPEATS_FOR_CANDIDATE = 3;

export function lessonFor(p: Position, reason: string, r: number, assetClass: string) {
  const against = (p.side === "long" && p.regime === "trending down") || (p.side === "short" && p.regime === "trending up");
  const context = against ? "against the trend" : p.regime === "ranging" ? "in a range" : "with the trend";
  const outcome = r > 0 ? "win" : "loss";
  const base = `${p.side} ${p.symbol} ${context} at ${p.leverage}x, ${r >= 0 ? "+" : ""}${r.toFixed(2)}R.`;
  const why: Record<string, string> = {
    stop_loss: against ? "The hourly regime pointed the other way and price kept going." : "Price hit the stop before TP1, so the entry was early or the stop too tight for this market.",
    trailing_stop: "Half was banked at TP1 and the trail closed the rest.",
    take_profit_2: "Both targets were reached, the council read this setup well.",
    time_exit: r > 0 ? "The move was slow but still paid within an hour." : "The expected move did not come within an hour, and costs did the rest.",
    kill_switch: "Closed by the kill switch, so it says little about the setup.",
    liquidated: "Price gapped past the stop to liquidation.",
  };
  return { pattern: `${assetClass} ${p.side} ${context}: ${reason.replaceAll("_", " ")} (${outcome})`, lesson: `${base} ${why[reason] ?? ""}`.trim() };
}
