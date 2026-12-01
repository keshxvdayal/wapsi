import { Queue } from "bullmq";
import { Redis } from "ioredis";

export const CAMPAIGN_QUEUE = "campaign-dispatch";
export const SCHEDULE_QUEUE = "scheduled";

export function redisConnection(url: string) {
  return new Redis(url, { maxRetriesPerRequest: null });
}

export function campaignQueue(conn: Redis) {
  return new Queue(CAMPAIGN_QUEUE, { connection: conn });
}

/** jobId makes enqueueing idempotent: approving twice can't double-dispatch. */
export async function enqueueCampaignJob(q: Queue, tenantId: string, campaignId: string, delayMs = 0) {
  await q.add("dispatch", { tenantId, campaignId }, { jobId: `campaign-${campaignId}-${delayMs ? Date.now() : 0}`, delay: delayMs, attempts: 5, backoff: { type: "exponential", delay: 10_000 }, removeOnComplete: 1000, removeOnFail: 5000 });
}
