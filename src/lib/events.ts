import { newYorkToMs } from "./market/hours";

export type MacroKind = "CPI" | "NFP" | "PCE" | "FOMC";
export interface MacroEvent { kind: MacroKind; date: string; time: string; atMs: number }
export interface MacroCalendar { events: MacroEvent[]; source: "built-in" | "env"; warning: string | null }

/**
 * Release dates as published by the agencies, checked 24 December 2026.
 *   CPI, NFP: https://www.bls.gov/schedule/2027/home.htm
 *   PCE:      https://www.bea.gov/news/schedule/next-year
 *   FOMC:     https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm (decision day)
 * Agencies do move dates. Use MACRO_CALENDAR_JSON to correct one without a code change.
 */
const OFFICIAL: Record<MacroKind, { time: string; dates: string[] }> = {
  CPI: {
    time: "08:30",
    dates: ["2027-01-13", "2027-02-11", "2027-03-10", "2027-04-13", "2027-05-12", "2027-06-10",
      "2027-07-14", "2027-08-11", "2027-09-14", "2027-10-14", "2027-11-10", "2027-12-10"],
  },
  NFP: {
    time: "08:30",
    dates: ["2027-01-08", "2027-02-05", "2027-03-05", "2027-04-02", "2027-05-07", "2027-06-04",
      "2027-07-02", "2027-08-06", "2027-09-03", "2027-10-08", "2027-11-05", "2027-12-03"],
  },
  PCE: {
    time: "08:30",
    dates: ["2026-12-23", "2027-01-28", "2027-02-25", "2027-03-31", "2027-04-29", "2027-05-27", "2027-06-25",
      "2027-07-29", "2027-08-25", "2027-09-30", "2027-10-28", "2027-11-24", "2027-12-22"],
  },
  FOMC: {
    time: "14:00",
    dates: ["2026-12-09", "2027-01-27", "2027-03-17", "2027-04-28", "2027-06-09", "2027-07-28",
      "2027-09-15", "2027-10-27", "2027-11-17", "2028-01-26"],
  },
};

const make = (kind: MacroKind, date: string, time: string): MacroEvent => ({ kind, date, time, atMs: newYorkToMs(date, time) });
const byTime = (a: MacroEvent, b: MacroEvent) => a.atMs - b.atMs;
const BUILT_IN: MacroEvent[] = (Object.keys(OFFICIAL) as MacroKind[])
  .flatMap((k) => OFFICIAL[k].dates.map((d) => make(k, d, OFFICIAL[k].time)))
  .sort(byTime);

function parseOverride(raw: string): MacroEvent[] {
  const data: unknown = JSON.parse(raw);
  if (!Array.isArray(data) || data.length === 0) throw new Error("expected a non-empty array");
  return data.map((row, i) => {
    const { kind, date, time } = (row ?? {}) as Record<string, unknown>;
    if (typeof kind !== "string" || !Object.hasOwn(OFFICIAL, kind)) throw new Error(`item ${i}: kind must be CPI, NFP, PCE or FOMC`);
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toJSON()?.slice(0, 10) !== date) {
      throw new Error(`item ${i}: date must be a real YYYY-MM-DD date`);
    }
    const at = time ?? OFFICIAL[kind as MacroKind].time;
    if (typeof at !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) throw new Error(`item ${i}: time must be HH:MM New York time`);
    return make(kind as MacroKind, date, at);
  }).sort(byTime);
}

/** MACRO_CALENDAR_JSON: [{"kind":"CPI","date":"2027-01-13","time":"08:30"}]. Replaces the built-in list. */
export function loadMacroCalendar(nowMs: number, raw = process.env.MACRO_CALENDAR_JSON): MacroCalendar {
  let events = BUILT_IN;
  let source: MacroCalendar["source"] = "built-in";
  let warning: string | null = null;
  if (raw?.trim()) {
    try { events = parseOverride(raw); source = "env"; }
    catch (e) { warning = `MACRO_CALENDAR_JSON was ignored (${(e as Error).message}). Using the built-in calendar.`; }
  }
  if (!events.some((e) => e.atMs > nowMs)) {
    warning = [warning, "The macro calendar has no future events, so the event filter is not protecting trades."].filter(Boolean).join(" ");
  }
  return { events, source, warning };
}

/** No new trades from 60 minutes before (a full max hold) to 30 minutes after a release. */
export const BLACKOUT_BEFORE_MIN = 60;
export const BLACKOUT_AFTER_MIN = 30;

export function activeBlackout(cal: MacroCalendar, nowMs: number): MacroEvent | null {
  return cal.events.find((e) => nowMs >= e.atMs - BLACKOUT_BEFORE_MIN * 60_000 && nowMs <= e.atMs + BLACKOUT_AFTER_MIN * 60_000) ?? null;
}
export const upcomingEvents = (cal: MacroCalendar, nowMs: number, n = 5) => cal.events.filter((e) => e.atMs > nowMs).slice(0, n);
