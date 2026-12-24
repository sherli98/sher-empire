/** One GitHub Actions run: restore state, do what was asked, scan, export JSON for the site, save state. */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { randomUUID } from "node:crypto";
import { confirmAction, prepareAction } from "../src/lib/actions";
import { runBacktest } from "../src/lib/backtest";
import { DEFAULT_CONFIG, STARTING_BALANCE, type EngineConfig } from "../src/lib/config";
import { dumpTables, restoreTables } from "../src/lib/db/backup";
import { openDb } from "../src/lib/db/client";
import { runScan } from "../src/lib/engine";
import { fetchCandles } from "../src/lib/market/feeds";
import { loadSettings } from "../src/lib/settings";
import { dashboard, logs, scorecards } from "../src/lib/state";
import { SYMBOL_MAP, SYMBOLS } from "../src/lib/symbols";

const env = process.env;
const STATE = env.STATE_FILE || "state/state.json.gz";
const OUT = env.DATA_DIR || "out/data";
const actor = `github:${env.GITHUB_ACTOR || "schedule"}`;
const say = (line: string) => { console.log(line); if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n\n`); };
const PERCENT = new Set<keyof EngineConfig>(["riskPct", "maxPortfolioMarginPct", "dailyLossHaltPct", "maxDrawdownHaltPct", "takerFeeRate"]);

const db = await openDb();
if (existsSync(STATE)) await restoreTables(db, JSON.parse(gunzipSync(readFileSync(STATE)).toString()));
else say("No saved state, starting a new paper account.");

let problem: string | null = null;
const request = env.ACTION || "scan";
const ACTIONS: Record<string, string> = { "stop trading": "kill_on", "resume trading": "kill_off", "new paper run": "new_run", "change setting": "update_config", "approve gate": "approve_gate" };

try {
  if (ACTIONS[request]) {
    if (env.CONFIRM !== "YES") throw new Error("Nothing changed. Type YES in the confirm box to run this action.");
    let payload = {};
    if (request === "change setting") {
      const key = env.SETTING as keyof EngineConfig, value = Number(env.VALUE);
      if (!Object.hasOwn(DEFAULT_CONFIG, key) || !env.VALUE?.trim() || !Number.isFinite(value)) throw new Error("Pick a setting and type a number.");
      payload = { [key]: PERCENT.has(key) ? +(value / 100).toFixed(8) : value };
    }
    const step1 = await prepareAction(db, ACTIONS[request], payload, actor);
    if (step1.status !== 200) throw new Error(String(step1.body.error));
    const step2 = await confirmAction(db, String(step1.body.token), actor);
    if (step2.status !== 200) throw new Error(String(step2.body.error));
    say(String(step2.body.message));
  } else if (request === "backtest") {
    const spec = SYMBOL_MAP.get(env.SYMBOL ?? ""), days = Number(env.DAYS);
    if (!spec || ![3, 7, 14].includes(days)) throw new Error("Pick a market and 3, 7 or 14 days.");
    const now = Date.now(), all = await fetchCandles(spec, "5m", days * 288 + 150);
    const candles = all.slice(Math.max(0, all.findIndex((c) => c.t >= now - days * 86_400_000) - 150)).filter((c) => c.t + 300_000 <= now);
    const result = await runBacktest(spec, candles, (await loadSettings(db)).config, STARTING_BALANCE);
    await db.query("INSERT INTO backtests (id, symbol, days, result) VALUES ($1,$2,$3,$4)", [randomUUID(), spec.symbol, days, JSON.stringify(result)]);
    say(`Backtest ${spec.symbol}, ${days} days: ${result.stats.trades} trades, net $${(result.endEquity - result.startEquity).toFixed(2)}.`);
  }
} catch (e) { problem = (e as Error).message; say(`Problem: ${problem}`); }

const scan = await runScan(db, "github");
say(scan.message);
if (scan.status === "failed") problem ??= scan.message;

mkdirSync(OUT, { recursive: true });
const write = (name: string, data: unknown) => writeFileSync(`${OUT}/${name}.json`, JSON.stringify(data));
const state = await dashboard(db, "github");
for (const w of state.scan?.warnings ?? []) say(`Warning: ${w}`);
write("state", { ...state, repoUrl: env.GITHUB_REPOSITORY ? `https://github.com/${env.GITHUB_REPOSITORY}` : null });
write("logs", await logs(db));
write("scorecards", await scorecards(db));
for (const s of SYMBOLS.filter((x) => x.cls === "commodity")) {
  try { write(`candles-${s.symbol}`, { candles: (await fetchCandles(s, "5m", 300)).slice(-90) }); }
  catch { write(`candles-${s.symbol}`, { candles: [], error: `No price data for ${s.symbol} at the last scan.` }); }
}
mkdirSync("state", { recursive: true });
writeFileSync(STATE, gzipSync(JSON.stringify(await dumpTables(db)), { level: 9 }));
await db.close();
if (problem) writeFileSync("state/problem.txt", problem);
