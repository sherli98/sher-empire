import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export type Row = Record<string, any>;
export interface Queryable { query<T extends Row = Row>(text: string, params?: unknown[]): Promise<T[]> }
export interface Db extends Queryable {
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  kind: "postgres" | "pglite";
  close(): Promise<void>;
}

async function openPostgres(url: string): Promise<Db> {
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 10_000 });
  pool.on("error", (e) => console.error("[db] idle client error:", e.message));
  return {
    kind: "postgres",
    query: async (text, params) => (await pool.query(text, params as any[])).rows as any,
    async tx(fn) {
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        await client.query("BEGIN");
        const out = await fn({ query: async (t, p) => (await client.query(t, p as any[])).rows as any });
        await client.query("COMMIT");
        return out;
      } catch (e) {
        await client.query("ROLLBACK").catch((err: Error) => { broken = err; });
        throw e;
      } finally { client.release(broken); }
    },
    close: () => pool.end(),
  };
}

async function openPglite(dir: string | undefined): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  if (dir) mkdirSync(dir, { recursive: true });
  const db = await PGlite.create(dir);
  return {
    kind: "pglite",
    query: async (text, params) => (await db.query(text, params as any[])).rows as any,
    tx: (fn) => db.transaction((t) => fn({ query: async (text, params) => (await t.query(text, params as any[])).rows as any })) as any,
    close: () => db.close(),
  };
}

export async function migrate(db: Db, dir = path.join(/*turbopackIgnore: true*/ process.cwd(), "migrations")) {
  const files = readdirSync(/*turbopackIgnore: true*/ dir).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
  await db.tx(async (q) => {
    await q.query("SELECT pg_advisory_xact_lock(727001)");
    await q.query("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())");
    const done = new Map((await q.query("SELECT name, checksum FROM schema_migrations")).map((r) => [r.name, r.checksum]));
    for (const name of files) {
      const sql = readFileSync(/*turbopackIgnore: true*/ path.join(dir, name), "utf8").replace(/\r\n/g, "\n");
      const checksum = createHash("sha256").update(sql).digest("hex");
      if (done.has(name)) {
        if (done.get(name) !== checksum) throw new Error(`Migration ${name} was edited after it ran. Add a new migration instead.`);
        continue;
      }
      for (const statement of splitSql(sql)) await q.query(statement);
      await q.query("INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)", [name, checksum]);
    }
  });
}

/** Splits on semicolons, leaving $$ function bodies whole. */
function splitSql(sql: string): string[] {
  const out: string[] = [];
  let cur = "", inBody = false;
  for (const line of sql.split("\n")) {
    if (!inBody && line.trim().startsWith("--")) continue;
    if ((line.match(/\$\$/g)?.length ?? 0) % 2) inBody = !inBody;
    cur += line + "\n";
    if (!inBody && line.trimEnd().endsWith(";")) { out.push(cur); cur = ""; }
  }
  if (cur.trim()) out.push(cur);
  return out;
}

export async function openDb(opts: { url?: string; dir?: string } = {}): Promise<Db> {
  const db = opts.url ? await openPostgres(opts.url) : await openPglite(opts.dir);
  try { await migrate(db); } catch (e) { await db.close().catch(() => {}); throw e; }
  return db;
}

const store = globalThis as unknown as { __sherDb?: Promise<Db> };

export function getDb(): Promise<Db> {
  if (!store.__sherDb) {
    const url = process.env.DATABASE_URL;
    if (!url && process.env.VERCEL) return Promise.reject(new Error("Set DATABASE_URL. The local database needs a disk that serverless hosting does not keep."));
    store.__sherDb = openDb(url ? { url } : { dir: process.env.PGLITE_DIR || path.join(/*turbopackIgnore: true*/ process.cwd(), "data", "pglite") });
    store.__sherDb.catch(() => { store.__sherDb = undefined; });
  }
  return store.__sherDb;
}
