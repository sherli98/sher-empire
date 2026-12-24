import type { Queryable } from "../db/client";

export type Outcome = "allowed" | "blocked" | "info";
export async function audit(q: Queryable, event: string, outcome: Outcome, actor: string, detail: object = {}) {
  await q.query("INSERT INTO security_audit_log (event, outcome, actor, detail) VALUES ($1,$2,$3,$4)", [event, outcome, actor, JSON.stringify(detail)]);
}
