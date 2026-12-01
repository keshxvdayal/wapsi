import pg from "pg";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

export * from "./crypto.js";

// bigint (int8) → JS number. Safe: all our bigint columns (paise, micro-INR, counts) stay well
// under 2^53 at design targets; guarded at the edges by Number.isSafeInteger checks.
pg.types.setTypeParser(20, (v) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new RangeError(`int8 value ${v} exceeds safe integer range`);
  return n;
});
// numeric → number (only used for quantities)
pg.types.setTypeParser(1700, (v) => Number(v));

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

export function createPool(connectionString = process.env.DATABASE_URL ?? "postgres://localhost:5432/wapsi_dev", max = 20): Db {
  return new pg.Pool({ connectionString, max, application_name: "wapsi" });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Run `fn` in a transaction as the non-owner `wapsi_app` role with the tenant set.
 * RLS policies then restrict every query to this tenant (ADR-002).
 */
export async function withTenant<T>(db: Db, tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!UUID_RE.test(tenantId)) throw new Error("withTenant: invalid tenant id");
  const client = await db.connect();
  try {
    await client.query("begin");
    await client.query("set local role wapsi_app");
    await client.query("select set_config('app.tenant_id', $1, true)", [tenantId]);
    const out = await fn(client);
    await client.query("commit");
    return out;
  } catch (e) {
    await client.query("rollback").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/**
 * Owner-role transaction with no tenant. ONLY for the reviewed system queries
 * (services/api/src/db/system.ts), migrations and seeds.
 */
export async function withSystem<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("begin");
    const out = await fn(client);
    await client.query("commit");
    return out;
  } catch (e) {
    await client.query("rollback").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../migrations");

export async function migrate(db: Db, log: (s: string) => void = console.log): Promise<string[]> {
  await db.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
  const done = new Set((await db.query<{ name: string }>("select name from schema_migrations")).rows.map((r) => r.name));
  const applied: string[] = [];
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = await readFile(path.join(MIGRATIONS_DIR, f), "utf8");
    await withSystem(db, async (tx) => {
      await tx.query("select pg_advisory_xact_lock(727274)"); // one migrator at a time
      const again = await tx.query("select 1 from schema_migrations where name = $1", [f]);
      if (again.rowCount) return;
      await tx.query(sql);
      await tx.query("insert into schema_migrations (name) values ($1)", [f]);
      applied.push(f);
      log(`applied ${f}`);
    });
  }
  return applied;
}

/** Create a database if it doesn't exist (dev/test convenience). */
export async function ensureDatabase(adminUrl: string, name: string): Promise<boolean> {
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error("invalid database name");
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    const r = await admin.query("select 1 from pg_database where datname = $1", [name]);
    if (r.rowCount) return false;
    await admin.query(`create database ${name}`);
    return true;
  } finally {
    await admin.end();
  }
}

export async function dropDatabase(adminUrl: string, name: string): Promise<void> {
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error("invalid database name");
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(`drop database if exists ${name} with (force)`);
  } finally {
    await admin.end();
  }
}

export { seedGlobal } from "./seed.js";
