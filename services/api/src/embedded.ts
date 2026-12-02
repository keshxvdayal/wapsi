import type { FastifyInstance } from "fastify";
import { createPool } from "@wapsi/db";
import { FakeProvider } from "@wapsi/messaging";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { LogNotifier, makeProviderFor, type AppDeps } from "./deps.js";
import { campaignQueue, enqueueCampaignJob, redisConnection } from "./queue.js";

/**
 * The API as an in-process Fastify instance, for hosting inside a serverless function
 * (apps/web's /api route on Vercel) instead of a long-running server. Same routes, same
 * config, same database rules; requests are dispatched with `app.inject`.
 * Small pool: each function instance holds only a few connections to the Supabase pooler.
 */
export async function createEmbeddedApi(): Promise<FastifyInstance> {
  const cfg = loadConfig();
  const db = createPool(cfg.databaseUrl, Number(process.env.DB_POOL_MAX ?? 3));
  const fakeProvider = new FakeProvider();
  const queue = cfg.redisUrl ? campaignQueue(redisConnection(cfg.redisUrl)) : null;
  let app: FastifyInstance | null = null;
  const deps: AppDeps = {
    db,
    cfg,
    fakeProvider,
    providerFor: makeProviderFor(cfg, fakeProvider),
    notifier: new LogNotifier((m) => app?.log.info(m), cfg.exposeDevOtp),
    enqueueCampaign: async (tenantId, campaignId) => {
      if (!queue) throw new Error("Sending campaigns needs REDIS_URL and the worker; not available in this deployment yet");
      await enqueueCampaignJob(queue, tenantId, campaignId);
    },
  };
  app = await buildApp(deps, { logger: true, docs: false });
  await app.ready();
  return app;
}
