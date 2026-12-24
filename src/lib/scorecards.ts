import type { Queryable } from "./db/client";
import { AGENTS } from "./agents/roster";
import { dynamicWeight, MIN_SCORED } from "./agents/weights";

export interface AgentScore {
  agent: string; role: string; specialty: string; scored: number; pending: number;
  accuracy: number | null; calibrationError: number | null; rContribution: number; vetoValue: number | null; vetoes: number; weight: number;
}

/** Based on each agent's latest 200 scored calls. */
export async function agentScores(q: Queryable): Promise<AgentScore[]> {
  const stats = await q.query(
    `SELECT agent, count(*)::int AS n, avg(CASE WHEN correct THEN 1.0 ELSE 0.0 END)::float8 AS acc, avg(confidence)::float8 AS conf
     FROM (SELECT agent, correct, confidence, row_number() OVER (PARTITION BY agent ORDER BY decided_at DESC) AS rn
           FROM agent_decisions WHERE move_pct IS NOT NULL AND NOT is_veto) x WHERE rn <= 200 GROUP BY agent`);
  const pending = await q.query("SELECT agent, count(*)::int AS n FROM agent_decisions WHERE move_pct IS NULL AND NOT expired AND NOT is_veto GROUP BY agent");
  const rs = await q.query("SELECT agent, sum(r)::float8 AS r FROM agent_trade_r GROUP BY agent");
  // What each vetoed trade would have made after 4h, bounded by its stop (-1R) and TP2 (+2R), with the sign flipped.
  const [veto] = await q.query(
    `SELECT count(*)::int AS n, sum(-least(2, greatest(-1, direction * move_pct / stop_pct)))::float8 AS v
     FROM agent_decisions WHERE is_veto AND move_pct IS NOT NULL`);
  const by = (rows: any[]) => new Map(rows.map((r) => [r.agent, r]));
  const s = by(stats), p = by(pending), r = by(rs);
  return AGENTS.map((a) => {
    const row = s.get(a.name);
    const scored = row?.n ?? 0;
    const accuracy = scored ? row.acc : null;
    const calibrationError = scored ? Math.abs(row.conf - row.acc) : null;
    return {
      agent: a.name, role: a.role, specialty: a.specialty, scored, pending: p.get(a.name)?.n ?? 0, accuracy, calibrationError,
      rContribution: r.get(a.name)?.r ?? 0,
      vetoValue: a.name === "Levi" && veto?.n ? veto.v : null, vetoes: a.name === "Levi" ? veto?.n ?? 0 : 0,
      weight: dynamicWeight(scored, accuracy ?? 0.5, calibrationError ?? 0),
    };
  });
}
export { MIN_SCORED };
