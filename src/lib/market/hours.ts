import type { AssetClass } from "../symbols";

const DAY = 86_400_000;
const fmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit",
});

export function newYork(ms: number) {
  const p = Object.fromEntries(fmt.formatToParts(ms).map((x) => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, year: +p.year, minutes: +p.hour * 60 + +p.minute, weekday: new Date(`${date}T00:00:00Z`).getUTCDay() };
}

/** "2027-01-13", "08:30" New York time -> epoch ms, correct across daylight saving. */
export function newYorkToMs(date: string, time: string): number {
  const guess = Date.parse(`${date}T${time}:00Z`);
  for (const offset of [4, 5]) {
    const ms = guess + offset * 3_600_000;
    const ny = newYork(ms);
    const [h, m] = time.split(":").map(Number);
    if (ny.date === date && ny.minutes === h * 60 + m) return ms;
  }
  return guess + 5 * 3_600_000;
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const utc = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d);
const nth = (y: number, m: number, weekday: number, n: number) => {
  const first = new Date(utc(y, m, 1)).getUTCDay();
  return utc(y, m, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7);
};
function easter(y: number) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  return utc(y, month, ((h + l - 7 * m + 114) % 31) + 1);
}

const cache = new Map<number, { closed: Map<string, string>; early: Map<string, string> }>();

/** NYSE full closures and 13:00 early closes, from the exchange's standing rules. */
export function usHolidays(year: number) {
  const hit = cache.get(year);
  if (hit) return hit;
  const closed = new Map<string, string>();
  const early = new Map<string, string>();
  const fixed = (m: number, d: number, name: string, saturdayRolls = true) => {
    const ms = utc(year, m, d);
    const wd = new Date(ms).getUTCDay();
    if (wd === 0) closed.set(iso(ms + DAY), name);
    else if (wd === 6) { if (saturdayRolls) closed.set(iso(ms - DAY), name); }
    else closed.set(iso(ms), name);
  };
  fixed(1, 1, "New Year's Day", false);
  closed.set(iso(nth(year, 1, 1, 3)), "Martin Luther King Jr. Day");
  closed.set(iso(nth(year, 2, 1, 3)), "Presidents' Day");
  closed.set(iso(easter(year) - 2 * DAY), "Good Friday");
  const may31 = utc(year, 5, 31);
  closed.set(iso(may31 - ((new Date(may31).getUTCDay() + 6) % 7) * DAY), "Memorial Day");
  fixed(6, 19, "Juneteenth");
  fixed(7, 4, "Independence Day");
  closed.set(iso(nth(year, 9, 1, 1)), "Labor Day");
  const thanksgiving = nth(year, 11, 4, 4);
  closed.set(iso(thanksgiving), "Thanksgiving");
  fixed(12, 25, "Christmas");

  const maybeEarly = (ms: number, name: string) => {
    const wd = new Date(ms).getUTCDay();
    if (wd >= 1 && wd <= 5 && !closed.has(iso(ms))) early.set(iso(ms), name);
  };
  maybeEarly(utc(year, 7, 3), "Independence Day eve");
  maybeEarly(thanksgiving + DAY, "day after Thanksgiving");
  maybeEarly(utc(year, 12, 24), "Christmas Eve");
  const value = { closed, early };
  cache.set(year, value);
  return value;
}

export interface MarketStatus { open: boolean; reason: string; minutesToClose: number }
const OPEN = (minutesToClose: number, reason = "Open"): MarketStatus => ({ open: true, reason, minutesToClose });
const CLOSED = (reason: string): MarketStatus => ({ open: false, reason, minutesToClose: 0 });

export function marketStatus(cls: AssetClass, nowMs: number): MarketStatus {
  if (cls === "crypto") return OPEN(Infinity, "Open 24/7");
  const { date, year, minutes, weekday } = newYork(nowMs);
  const { closed, early } = usHolidays(year);

  if (cls === "stock" || cls === "index") {
    if (weekday === 0 || weekday === 6) return CLOSED("US market closed for the weekend");
    const holiday = closed.get(date);
    if (holiday) return CLOSED(`US market closed: ${holiday}`);
    const earlyName = early.get(date);
    const close = earlyName ? 13 * 60 : 16 * 60;
    if (minutes < 9 * 60 + 30) return CLOSED("US market not open yet");
    if (minutes >= close) return CLOSED(earlyName ? `US market closed early: ${earlyName}` : "US market closed for the day");
    return OPEN(close - minutes);
  }

  // Futures and FX trade Sunday evening to Friday 17:00 New York time.
  // Their own holiday hours vary, and the stale-price check covers those.
  const weekOpen = cls === "commodity" ? 18 * 60 : 17 * 60;
  const label = cls === "commodity" ? "Futures" : "FX";
  if (weekday === 6 || (weekday === 0 && minutes < weekOpen) || (weekday === 5 && minutes >= 17 * 60)) {
    return CLOSED(`${label} closed for the weekend`);
  }
  if (cls === "commodity") {
    if (minutes >= 17 * 60 && minutes < 18 * 60) return CLOSED("Futures daily break");
    return OPEN(minutes < 17 * 60 ? 17 * 60 - minutes : 24 * 60 - minutes + 17 * 60);
  }
  return OPEN(weekday === 5 ? 17 * 60 - minutes : Infinity);
}
