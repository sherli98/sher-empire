import { DEFAULT_CONFIG, validateConfig, type EngineConfig } from "./config";
import type { Queryable } from "./db/client";

export interface Settings { config: EngineConfig; killSwitch: boolean; gateApprovedAt: string | null }

export async function loadSettings(q: Queryable): Promise<Settings> {
  const [row] = await q.query("SELECT config, kill_switch, gate_approved_at FROM settings WHERE id = 1");
  // Stored values are checked again on every read, so editing the database cannot raise a limit.
  const checked = validateConfig(row.config);
  return { config: checked.ok ? checked.config : { ...DEFAULT_CONFIG }, killSwitch: row.kill_switch, gateApprovedAt: row.gate_approved_at };
}

export function reportTimezone() {
  const tz = process.env.REPORT_TIMEZONE || "Asia/Jerusalem";
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return tz; } catch { return "UTC"; }
}
export function localClock(nowMs: number) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: reportTimezone(), hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
  }).formatToParts(nowMs).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: +parts.hour };
}
