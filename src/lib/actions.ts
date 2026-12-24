import type { Db } from "./db/client";
import { withBookLock } from "./db/book-lock";
import { validateConfig, type EngineConfig } from "./config";
import { runScan } from "./engine";
import { audit } from "./security/audit";
import { prepare, redeem } from "./security/confirm";
import { loadSettings } from "./settings";
import { readinessGate } from "./state";

type Reply = { status: number; body: Record<string, unknown> };
const fail = (status: number, error: string): Reply => ({ status, body: { error } });

export async function prepareAction(db: Db, action: unknown, payload: unknown, actor: string): Promise<Reply> {
  if (action === "update_config") {
    const { config } = await loadSettings(db);
    const checked = validateConfig(payload, config);
    if (!checked.ok) {
      await audit(db, "config_rejected", "blocked", actor, { errors: checked.errors });
      return fail(422, checked.errors.join(" "));
    }
    const changes = Object.entries(checked.config).filter(([k, v]) => config[k as keyof EngineConfig] !== v).map(([key, to]) => ({ key, from: config[key as keyof EngineConfig], to }));
    if (!changes.length) return fail(422, "Nothing changed.");
    const patch = Object.fromEntries(changes.map((c) => [c.key, c.to]));
    return { status: 200, body: { ...(await prepare(db, action, patch)), changes } };
  }
  if (action === "new_run" || action === "kill_on" || action === "kill_off") return { status: 200, body: { ...(await prepare(db, action, {})) } };
  if (action === "approve_gate") {
    const { gate } = await readinessGate(db);
    if (!gate.criteriaMet) {
      await audit(db, "gate_approval", "blocked", actor, { failed: gate.checks.filter((c) => !c.pass).map((c) => c.label) });
      return fail(409, "The paper results do not meet every requirement yet.");
    }
    return { status: 200, body: { ...(await prepare(db, action, {})) } };
  }
  return fail(400, "Unknown action.");
}

export async function confirmAction(db: Db, token: string, actor: string): Promise<Reply> {
  const outcome = await withBookLock(db, async (q): Promise<Reply & { flatten?: boolean }> => {
    const item = await redeem(q, token);
    if (!item) return fail(410, "That confirmation expired. Start again.");
    if (item.action === "update_config") {
      const { config } = await loadSettings(q);
      const checked = validateConfig(item.payload, config);
      if (!checked.ok) return fail(422, checked.errors.join(" "));
      await q.query("UPDATE settings SET config = $1, updated_at = now() WHERE id = 1", [JSON.stringify(checked.config)]);
      await audit(q, "config_changed", "allowed", actor, { from: Object.fromEntries(Object.keys(item.payload).map((k) => [k, config[k as keyof EngineConfig]])), to: item.payload });
      return { status: 200, body: { message: "Settings saved. They apply from the next scan." } };
    }
    if (item.action === "kill_on" || item.action === "kill_off") {
      const on = item.action === "kill_on";
      await q.query("UPDATE settings SET kill_switch = $1, updated_at = now() WHERE id = 1", [on]);
      await audit(q, on ? "kill_switch_on" : "kill_switch_off", "allowed", actor);
      return { status: 200, body: { message: on ? "" : "Trading resumed. New trades can open on the next scan." }, flatten: on };
    }
    if (item.action === "new_run") {
      // Old trades stay in the logs. Only the balance and the gate's evidence start over.
      const [{ n }] = await q.query("SELECT count(*)::int AS n FROM positions WHERE status = 'open'");
      if (n) return fail(409, "Close open positions first. The kill switch does that.");
      const [old] = await q.query("SELECT * FROM account WHERE id = 1");
      await q.query("UPDATE account SET cash = starting_balance, peak_equity = starting_balance, max_drawdown = 0, run_number = run_number + 1, run_started_at = now() WHERE id = 1");
      await q.query("UPDATE settings SET gate_approved_at = NULL WHERE id = 1");
      await q.query("DELETE FROM daily_state");
      await audit(q, "new_paper_run", "allowed", actor, { endedRun: old.run_number, finalCash: +old.cash.toFixed(2), maxDrawdownPct: +(old.max_drawdown * 100).toFixed(1) });
      return { status: 200, body: { message: "New paper run started with $10,000." } };
    }
    // Checked again here, because results can change between the two steps.
    if (!(await readinessGate(q)).gate.criteriaMet) return fail(409, "The paper results no longer meet every requirement.");
    await q.query("UPDATE settings SET gate_approved_at = now() WHERE id = 1");
    await audit(q, "gate_approval", "allowed", actor);
    return { status: 200, body: { message: "Approval recorded. This app still trades on paper only." } };
  });
  if (outcome.flatten) {
    const scan = await runScan(db, "kill");
    outcome.body.message = scan.status === "done" ? `Trading stopped. ${scan.closed} position${scan.closed === 1 ? "" : "s"} closed.` : "Trading stopped. Open positions could not be closed yet and will close on the next scan.";
  }
  return { status: outcome.status, body: outcome.body };
}
