/**
 * Background worker (same image as the API, different command). Jobs:
 *  - campaign-dispatch: send an approved campaign within budget, quiet hours and throttles
 *  - scheduled/daily-journeys: welcome, birthday, win-back for every tenant
 *  - scheduled/points-expiry: post expiry transactions for lots past their date
 */
import { Queue, Worker } from "bullmq";
import { createPool, withTenant } from "@wapsi/db";
import { FakeProvider } from "@wapsi/messaging";
import { expireEntries, unitsToExpire, type ProgramRules } from "@wapsi/loyalty-engine";
import { loadConfig } from "./config.js";
import { makeProviderFor } from "./deps.js";
import { dispatchCampaign, type DispatchDeps } from "./modules/campaigns.js";
import { runJourneys } from "./modules/journeys.js";
import { guestAccount, postTransaction, systemAccount } from "./modules/ledger.js";
import { listTenantIds } from "./db/system.js";
import { CAMPAIGN_QUEUE, SCHEDULE_QUEUE, campaignQueue, enqueueCampaignJob, redisConnection } from "./queue.js";
import type { Db } from "@wapsi/db";

export async function expirePoints(db: Db, tenantId: string, now = new Date()): Promise<number> {
  return withTenant(db, tenantId, async (tx) => {
    const progs = await tx.query<{ id: string; rules: ProgramRules }>(
      `select p.id, v.rules from loyalty_programs p join lateral (select rules from program_versions where program_id = p.id order by version desc limit 1) v on true where p.status = 'live'`,
    );
    let total = 0;
    const day = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
    for (const p of progs.rows) {
      if (p.rules.expiry.mode === "none") continue;
      const guests = await tx.query<{ guest_id: string; balance: number; last_activity: Date | null }>(
        `select a.guest_id, a.balance, (select max(created_at) from ledger_transactions t where t.guest_id = a.guest_id and t.program_id = $1 and t.kind in ('earn','redeem')) as last_activity
           from ledger_accounts a where a.program_id = $1 and a.owner_type = 'guest' and a.balance > 0`,
        [p.id],
      );
      for (const g of guests.rows) {
        const lots = await tx.query<{ units: number; expires_at: Date | null }>(
          `select units, expires_at from ledger_transactions t where t.guest_id = $1 and t.program_id = $2 and t.kind in ('earn','bonus','adjust') and t.units > 0
             and not exists (select 1 from ledger_transactions r where r.reverses_txn_id = t.id)`,
          [g.guest_id, p.id],
        );
        const sums = await tx.query<{ consumed: number; expired: number }>(
          `select coalesce(-sum(units) filter (where kind in ('redeem') or (kind = 'adjust' and units < 0)), 0)::bigint as consumed,
                  coalesce(-sum(units) filter (where kind = 'expire'), 0)::bigint as expired
             from ledger_transactions where guest_id = $1 and program_id = $2`,
          [g.guest_id, p.id],
        );
        const n = unitsToExpire(p.rules, {
          lots: lots.rows.map((l) => ({ units: l.units, expiresAt: l.expires_at })),
          consumedUnits: sums.rows[0]!.consumed,
          expiredUnits: sums.rows[0]!.expired,
          balance: g.balance,
          lastActivityAt: g.last_activity,
          now,
        });
        if (n <= 0) continue;
        const ga = await guestAccount(tx, tenantId, p.id, g.guest_id);
        const ex = await systemAccount(tx, tenantId, p.id, "expired");
        const r = await postTransaction(tx, { tenantId, programId: p.id, kind: "expire", idempotencyKey: `expire:${g.guest_id}:${p.id}:${day}`, entries: expireEntries(ga, ex, n), units: -n, guestId: g.guest_id, note: "points expired" });
        if (!r.replayed) total += n;
      }
    }
    return total;
  });
}

async function main() {
  const cfg = loadConfig();
  if (!cfg.redisUrl) throw new Error("REDIS_URL is required for the worker");
  const db = createPool(cfg.databaseUrl, 10);
  const conn = redisConnection(cfg.redisUrl);
  const queue = campaignQueue(conn);
  const fake = new FakeProvider();
  const deps: DispatchDeps = { db, providerFor: makeProviderFor(cfg, fake), maxPerSecond: cfg.whatsappMaxPerSecond };

  const campaigns = new Worker(
    CAMPAIGN_QUEUE,
    async (job) => {
      const { tenantId, campaignId } = job.data as { tenantId: string; campaignId: string };
      const r = await dispatchCampaign(deps, tenantId, campaignId);
      if (r.deferredUntil) await enqueueCampaignJob(queue, tenantId, campaignId, r.deferredUntil.getTime() - Date.now());
      return r;
    },
    { connection: conn, concurrency: 4 },
  );

  const scheduled = new Queue(SCHEDULE_QUEUE, { connection: conn });
  // Daily at 10:00 IST (04:30 UTC) for journeys; 00:30 IST for expiry.
  await scheduled.upsertJobScheduler("daily-journeys", { pattern: "30 4 * * *" }, { name: "daily-journeys" });
  await scheduled.upsertJobScheduler("points-expiry", { pattern: "0 19 * * *" }, { name: "points-expiry" });
  const sched = new Worker(
    SCHEDULE_QUEUE,
    async (job) => {
      const tenants = await listTenantIds(db);
      for (const t of tenants) {
        try {
          if (job.name === "daily-journeys") await runJourneys(deps, t);
          if (job.name === "points-expiry") await expirePoints(db, t);
        } catch (e) {
          console.error(`job ${job.name} failed for tenant ${t}`, e);
        }
      }
    },
    { connection: conn, concurrency: 1 },
  );

  for (const w of [campaigns, sched]) w.on("failed", (job, err) => console.error(`job ${job?.id} failed`, err));
  console.log("worker started");
  const shutdown = async () => {
    await Promise.all([campaigns.close(), sched.close(), queue.close(), scheduled.close()]);
    await db.end();
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => {
  console.error(e);
  process.exit(1);
});
