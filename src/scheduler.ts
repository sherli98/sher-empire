import { getDb } from "./lib/db/client";
import { runScan } from "./lib/engine";

const state = globalThis as unknown as { __sherScheduler?: NodeJS.Timeout };

/**
 * Checks every 20 seconds whether a scan is due. The interval itself is enforced
 * in the database, so several servers together still scan once per interval.
 * On serverless hosting this does not run: call /api/cron/scan instead.
 */
export function startScheduler() {
  if (state.__sherScheduler || process.env.VERCEL || process.env.SCHEDULER === "off") return;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { await runScan(await getDb(), "schedule"); }
    catch (e) { console.error("[scheduler]", (e as Error).message); }
    finally { busy = false; }
  };
  state.__sherScheduler = setInterval(tick, 20_000);
  state.__sherScheduler.unref();
  setTimeout(tick, 2_000).unref();
}
