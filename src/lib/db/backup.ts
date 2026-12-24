import type { Db } from "./client";

const TABLES = ["account", "settings", "scans", "positions", "executions", "trades", "signal_log", "symbol_snapshots", "agent_decisions", "agent_trade_r",
  "equity_history", "daily_state", "lessons", "backtests", "webhook_outbox", "security_audit_log"] as const;

export type Backup = { version: 1; tables: Record<string, unknown[]> };

export async function dumpTables(db: Db): Promise<Backup> {
  const tables: Backup["tables"] = {};
  for (const t of TABLES) tables[t] = JSON.parse((await db.query(`SELECT coalesce(json_agg(x), '[]')::text AS j FROM ${t} x`))[0].j);
  return { version: 1, tables };
}

/** Fills a freshly migrated database. All or nothing. */
export async function restoreTables(db: Db, backup: Backup) {
  if (backup.version !== 1 || backup.tables.account?.length !== 1 || backup.tables.settings?.length !== 1) throw new Error("Saved state is incomplete, refusing to use it");
  await db.tx(async (q) => {
    await q.query("DELETE FROM account"); await q.query("DELETE FROM settings");
    for (const t of TABLES) {
      const rows = backup.tables[t] ?? [];
      if (!rows.length) continue;
      const known = new Set((await q.query("SELECT column_name FROM information_schema.columns WHERE table_name = $1 AND table_schema = current_schema()", [t])).map((r) => r.column_name));
      // Only columns present in the backup are written, so a newer migration's defaults still apply.
      const cols = Object.keys(rows[0] as object).filter((c) => known.has(c)).map((c) => `"${c}"`).join(",");
      await q.query(`INSERT INTO ${t} (${cols}) SELECT ${cols} FROM json_populate_recordset(NULL::${t}, $1::text::json)`, [JSON.stringify(rows)]);
    }
    for (const t of ["signal_log", "agent_decisions", "lessons", "security_audit_log"]) {
      await q.query(`SELECT setval(pg_get_serial_sequence('${t}', 'id'), greatest((SELECT coalesce(max(id), 0) FROM ${t}), 1))`);
    }
  });
}
