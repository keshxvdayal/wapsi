import { createPool, ensureDatabase, migrate, seedGlobal } from "./index.js";

const url = process.env.DATABASE_URL ?? "postgres://localhost:5432/wapsi_dev";
const adminUrl = process.env.DATABASE_ADMIN_URL ?? url.replace(/\/[^/?]+(\?|$)/, "/postgres$1");
const cmd = process.argv[2];

async function main() {
  if (cmd === "setup") {
    const name = new URL(url).pathname.slice(1);
    const created = await ensureDatabase(adminUrl, name);
    console.log(created ? `created database ${name}` : `database ${name} exists`);
    return;
  }
  const db = createPool(url, 2);
  try {
    if (cmd === "migrate") {
      const applied = await migrate(db);
      console.log(applied.length ? `${applied.length} migration(s) applied` : "up to date");
    } else if (cmd === "seed") {
      await seedGlobal(db);
      console.log("seeded plans and rate cards");
    } else {
      console.error("usage: cli.ts setup|migrate|seed");
      process.exitCode = 1;
    }
  } finally {
    await db.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
