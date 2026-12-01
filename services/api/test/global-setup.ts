import { createPool, dropDatabase, ensureDatabase, migrate, seedGlobal } from "@wapsi/db";

export const TEST_DB_URL = process.env.TEST_DATABASE_URL ?? "postgres://localhost:5432/wapsi_test";

export default async function setup() {
  const admin = process.env.DATABASE_ADMIN_URL ?? TEST_DB_URL.replace(/\/[^/?]+(\?|$)/, "/postgres$1");
  const name = new URL(TEST_DB_URL).pathname.slice(1);
  await dropDatabase(admin, name);
  await ensureDatabase(admin, name);
  const db = createPool(TEST_DB_URL, 2);
  await migrate(db, () => {});
  await seedGlobal(db);
  await db.end();
}
