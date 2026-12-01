import { createPool } from "@wapsi/db";
import { FakeProvider } from "@wapsi/messaging";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { LogNotifier, makeProviderFor, type AppDeps } from "./deps.js";
import { campaignQueue, enqueueCampaignJob, redisConnection } from "./queue.js";

async function main() {
  const cfg = loadConfig();
  const db = createPool(cfg.databaseUrl);
  const fakeProvider = new FakeProvider();
  const queue = cfg.redisUrl ? campaignQueue(redisConnection(cfg.redisUrl)) : null;
  const deps: AppDeps = {
    db,
    cfg,
    fakeProvider,
    providerFor: makeProviderFor(cfg, fakeProvider),
    notifier: new LogNotifier((m) => app.log.info(m), cfg.exposeDevOtp),
    enqueueCampaign: async (tenantId, campaignId) => {
      if (!queue) throw new Error("REDIS_URL is required to send campaigns");
      await enqueueCampaignJob(queue, tenantId, campaignId);
    },
  };
  const app = await buildApp(deps, { logger: true });
  await app.listen({ port: cfg.port, host: "0.0.0.0" });

  const shutdown = async () => {
    app.log.info("shutting down");
    await app.close();
    await queue?.close();
    await db.end();
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
