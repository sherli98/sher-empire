import type { Db, Queryable } from "./client";

const BOOK_LOCK = 727002;

/**
 * Runs `fn` in one transaction while holding the trading-book lock. Anything
 * that touches cash or positions goes through here, so two servers, a manual
 * scan and the scheduler can never act on the same book at once.
 *
 * The lock belongs to the transaction, so it survives connection poolers and
 * is released by commit, rollback or a crash. Do network calls before this.
 */
export function withBookLock<T>(db: Db, fn: (q: Queryable) => Promise<T>): Promise<T> {
  return db.tx(async (q) => {
    await q.query("SELECT pg_advisory_xact_lock($1)", [BOOK_LOCK]);
    return fn(q);
  });
}
