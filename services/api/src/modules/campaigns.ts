import type { Db, Tx } from "@wapsi/db";
import { decryptPII, withTenant } from "@wapsi/db";
import {
  assignGroup,
  computeLift,
  estimateCost,
  holdoutWarning,
  inQuietHours,
  microToPaise,
  nextSendableAt,
  pickRate,
  ProviderError,
  suppressionReason,
  unitCostMicro,
  type MessageCategory,
  type RateCard,
  type WhatsAppProvider,
} from "@wapsi/messaging";
import { badRequest, conflict, notFound } from "../errors.js";
import { audit, emit } from "../lib/audit.js";
import { getSettings, policyFrom, refundSpend, reserveSpend } from "./spend.js";
import { getTemplateRow } from "./templates.js";

export interface Audience {
  lastVisitDaysMin?: number;
  lastVisitDaysMax?: number;
  minVisits?: number;
  maxVisits?: number;
  outletId?: string;
  /** RFM segment key (see analytics.SEGMENTS) */
  segment?: string;
}

function audienceSql(a: Audience, params: unknown[]): string {
  const w = ["g.erased_at is null"];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  if (a.lastVisitDaysMin !== undefined) w.push(`coalesce(g.last_visit_at, g.created_at) <= now() - make_interval(days => ${p(a.lastVisitDaysMin)})`);
  if (a.lastVisitDaysMax !== undefined) w.push(`coalesce(g.last_visit_at, g.created_at) > now() - make_interval(days => ${p(a.lastVisitDaysMax)})`);
  if (a.minVisits !== undefined) w.push(`g.visit_count >= ${p(a.minVisits)}`);
  if (a.maxVisits !== undefined) w.push(`g.visit_count <= ${p(a.maxVisits)}`);
  if (a.outletId) w.push(`exists (select 1 from bills b where b.guest_id = g.id and b.outlet_id = ${p(a.outletId)})`);
  if (a.segment) w.push(`g.id in (select id from guest_rfm where segment = ${p(a.segment)})`);
  return w.join(" and ");
}

interface Candidate {
  id: string;
  consent: "granted" | "revoked" | null;
  recent: number;
}

async function candidates(tx: Tx, audience: Audience, category: MessageCategory, windowDays: number): Promise<Candidate[]> {
  const params: unknown[] = [category === "marketing" ? "marketing" : "transactional", windowDays];
  const where = audienceSql(audience, params);
  const r = await tx.query<Candidate>(
    `select g.id,
       (select c.status from guest_consents c where c.guest_id = g.id and c.channel = 'whatsapp' and c.purpose = $1
         order by c.created_at desc, c.id desc limit 1) as consent,
       (select count(*)::int from campaign_recipients r join campaigns c2 on c2.id = r.campaign_id join templates t2 on t2.id = c2.template_id
         where r.guest_id = g.id and t2.category = 'marketing' and r.status in ('sending','sent','delivered','read')
           and r.sent_at > now() - make_interval(days => $2))
       + (select count(*)::int from journey_runs jr where jr.guest_id = g.id and jr.status in ('sent','delivered','read')
           and jr.created_at > now() - make_interval(days => $2)) as recent
     from guests g where ${where}`,
    params,
  );
  return r.rows;
}

async function rateCards(tx: Tx): Promise<RateCard[]> {
  const r = await tx.query<{ id: string; country: string; category: MessageCategory; rate_micro: number; tax_bps: number; effective_from: Date; effective_to: Date | null; source: string }>(
    "select * from rate_cards",
  );
  return r.rows.map((x) => ({
    id: x.id,
    country: x.country,
    category: x.category,
    rateMicro: x.rate_micro,
    taxBps: x.tax_bps,
    effectiveFrom: x.effective_from,
    effectiveTo: x.effective_to,
    source: x.source,
  }));
}

export async function rateFor(tx: Tx, category: MessageCategory, at = new Date()): Promise<RateCard> {
  try {
    return pickRate(await rateCards(tx), "IN", category, at);
  } catch (e) {
    throw conflict("no_rate_card", (e as Error).message);
  }
}

/** Pre-send estimate: who will get it, who's held out or suppressed, and the cost incl. GST. */
export async function estimateAudience(tx: Tx, tenantId: string, input: { templateId: string; audience: Audience; holdoutBps?: number; campaignKey?: string }) {
  const t = await getTemplateRow(tx, input.templateId);
  const s = await getSettings(tx, tenantId);
  const policy = policyFrom(s);
  const holdoutBps = input.holdoutBps ?? s.holdout_bps;
  const now = new Date();
  const list = await candidates(tx, input.audience, t.category, policy.frequencyWindowDays);
  const counts = { audience: list.length, control: 0, noConsent: 0, optedOut: 0, frequencyCap: 0, sendable: 0 };
  for (const c of list) {
    const reason = suppressionReason(policy, { consented: c.consent === "granted", optedOut: c.consent === "revoked", recentMarketingSends: Array.from({ length: c.recent }, () => now) }, t.category, now);
    if (reason === "no_consent") counts.noConsent++;
    else if (reason === "opted_out") counts.optedOut++;
    else if (reason === "frequency_cap") counts.frequencyCap++;
    else if (assignGroup(input.campaignKey ?? "estimate", c.id, holdoutBps) === "control") counts.control++;
    else counts.sendable++;
  }
  const card = await rateFor(tx, t.category);
  const cost = estimateCost(card, counts.sendable);
  const remaining = Math.max(0, s.monthly_cap_micro - s.month_spent_micro);
  const unit = unitCostMicro(card);
  return {
    counts,
    holdoutBps,
    holdoutWarning: holdoutWarning(holdoutBps),
    category: t.category,
    cost: { ...cost, totalPaise: microToPaise(cost.totalMicro), basePaise: microToPaise(cost.baseMicro), taxPaise: microToPaise(cost.taxMicro) },
    rateSource: card.source,
    budget: {
      monthlyCapMicro: s.monthly_cap_micro,
      spentThisMonthMicro: s.month_spent_micro,
      remainingMicro: remaining,
      affordableMessages: Math.floor(remaining / unit),
      willStopEarly: counts.sendable * unit > remaining,
    },
  };
}

export async function createCampaign(
  tx: Tx,
  tenantId: string,
  input: { name: string; templateId: string; audience: Audience; holdoutBps?: number; variables?: string[] },
  actor: string | null,
) {
  const t = await getTemplateRow(tx, input.templateId);
  if (t.category === "authentication") throw badRequest("invalid_template", "Authentication templates can't be used for campaigns");
  const s = await getSettings(tx, tenantId);
  const holdoutBps = input.holdoutBps ?? s.holdout_bps;
  const r = await tx.query<{ id: string }>(
    "insert into campaigns (tenant_id, name, template_id, audience, variables, holdout_bps, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id",
    [tenantId, input.name, input.templateId, JSON.stringify(input.audience), JSON.stringify(input.variables ?? []), holdoutBps, actor],
  );
  const id = r.rows[0]!.id;
  const est = await estimateAudience(tx, tenantId, { templateId: input.templateId, audience: input.audience, holdoutBps, campaignKey: id });
  await tx.query("update campaigns set estimate = $2 where id = $1", [id, JSON.stringify(est)]);
  await audit(tx, tenantId, { actorUserId: actor, action: "campaign.create", entity: "campaign", entityId: id, data: { holdoutBps } });
  return { id, estimate: est };
}

/**
 * Owner approval: freezes the audience into recipients (treated / control / suppressed) and
 * queues dispatch. Nothing is sent before this call.
 */
export async function approveCampaign(tx: Tx, tenantId: string, id: string, actor: string | null) {
  const c = await tx.query<{ status: string; template_id: string; audience: Audience; holdout_bps: number }>(
    "select status, template_id, audience, holdout_bps from campaigns where id = $1 for update",
    [id],
  );
  const camp = c.rows[0];
  if (!camp) throw notFound("Campaign not found");
  if (camp.status !== "draft") throw conflict("campaign_not_draft", "This campaign has already been approved");
  const t = await getTemplateRow(tx, camp.template_id);
  if (t.status !== "approved") throw conflict("template_not_approved", "The template must be approved by WhatsApp first");
  const wa = await tx.query("select 1 from whatsapp_accounts where status = 'connected'");
  if (!wa.rowCount) throw conflict("whatsapp_not_connected", "Connect your WhatsApp number first");

  const s = await getSettings(tx, tenantId);
  const policy = policyFrom(s);
  const now = new Date();
  const list = await candidates(tx, camp.audience, t.category, policy.frequencyWindowDays);
  const ids: string[] = [], grps: string[] = [], statuses: string[] = [], reasons: (string | null)[] = [];
  for (const g of list) {
    const grp = assignGroup(id, g.id, camp.holdout_bps);
    const reason = suppressionReason(policy, { consented: g.consent === "granted", optedOut: g.consent === "revoked", recentMarketingSends: Array.from({ length: g.recent }, () => now) }, t.category, now);
    ids.push(g.id);
    grps.push(grp);
    statuses.push(reason ? "suppressed" : grp === "control" ? "holdout" : "queued");
    reasons.push(reason);
  }
  await tx.query(
    `insert into campaign_recipients (tenant_id, campaign_id, guest_id, grp, status, suppression_reason)
     select $1, $2, * from unnest($3::uuid[], $4::text[], $5::text[], $6::text[]) on conflict (campaign_id, guest_id) do nothing`,
    [tenantId, id, ids, grps, statuses, reasons],
  );
  await tx.query("update campaigns set status = 'queued', approved_by = $2, started_at = now() where id = $1", [id, actor]);
  await audit(tx, tenantId, { actorUserId: actor, action: "campaign.approve", entity: "campaign", entityId: id, data: { recipients: ids.length } });
  await emit(tx, tenantId, "campaign.queued", { campaignId: id });
  return { recipients: ids.length, queued: statuses.filter((x) => x === "queued").length, holdout: statuses.filter((x) => x === "holdout").length };
}

export interface DispatchDeps {
  db: Db;
  providerFor: (tx: Tx, tenantId: string) => Promise<WhatsAppProvider>;
  maxPerSecond: number;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

export interface DispatchResult {
  sent: number;
  failed: number;
  skippedBudget: number;
  status: string;
  deferredUntil: Date | null;
}

/**
 * Worker: send queued recipients in batches. Each batch reserves budget in a short
 * transaction (hard stop at the cap), sends outside the transaction, then records results.
 */
export async function dispatchCampaign(deps: DispatchDeps, tenantId: string, campaignId: string, batchSize = 50): Promise<DispatchResult> {
  const out: DispatchResult = { sent: 0, failed: 0, skippedBudget: 0, status: "queued", deferredUntil: null };
  const now = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  for (;;) {
    const batch = await withTenant(deps.db, tenantId, async (tx) => {
      const c = await tx.query<{ status: string; template_id: string; variables: string[] }>(
        "select status, template_id, variables from campaigns where id = $1 for update",
        [campaignId],
      );
      const camp = c.rows[0];
      if (!camp) throw notFound("Campaign not found");
      if (camp.status !== "queued" && camp.status !== "sending") return { done: true as const, status: camp.status };
      const s = await getSettings(tx, tenantId);
      if (inQuietHours(policyFrom(s), now())) return { done: true as const, status: camp.status, deferredUntil: nextSendableAt(policyFrom(s), now()) };

      const t = await getTemplateRow(tx, camp.template_id);
      const card = await rateFor(tx, t.category, now());
      const unit = unitCostMicro(card);
      const q = await tx.query<{ id: string; guest_id: string; phone_enc: string; name: string | null }>(
        `select r.id, r.guest_id, g.phone_enc, g.name from campaign_recipients r join guests g on g.id = r.guest_id
          where r.campaign_id = $1 and r.status = 'queued' order by r.id limit $2 for update of r skip locked`,
        [campaignId, batchSize],
      );
      if (!q.rowCount) {
        await tx.query("update campaigns set status = 'sent', finished_at = now() where id = $1", [campaignId]);
        return { done: true as const, status: "sent" };
      }
      const k = await reserveSpend(tx, tenantId, q.rows.map((r) => `charge:${r.id}`), unit, {
        rateCardId: card.id,
        campaignId,
        recipientIds: q.rows.map((r) => r.id),
      });
      const reserved = q.rows.slice(0, k);
      if (k) {
        await tx.query("update campaign_recipients set status = 'sending', cost_micro = $2 where id = any($1::uuid[])", [reserved.map((r) => r.id), unit]);
        await tx.query("update campaigns set status = 'sending', spent_micro = spent_micro + $2 where id = $1", [campaignId, unit * k]);
      }
      let stopped = false;
      if (k < q.rows.length) {
        const sk = await tx.query("update campaign_recipients set status = 'skipped_budget' where campaign_id = $1 and status = 'queued' and not (id = any($2::uuid[]))", [
          campaignId,
          reserved.map((r) => r.id),
        ]);
        await tx.query("update campaigns set status = 'stopped_budget', finished_at = now() where id = $1", [campaignId]);
        await emit(tx, tenantId, "campaign.budget_stopped", { campaignId, skipped: sk.rowCount });
        await audit(tx, tenantId, { action: "campaign.budget_stopped", entity: "campaign", entityId: campaignId, data: { skipped: sk.rowCount } });
        out.skippedBudget += sk.rowCount ?? 0;
        stopped = true;
      }
      const org = await tx.query<{ name: string }>("select name from organizations where id = $1", [tenantId]);
      const provider = reserved.length ? await deps.providerFor(tx, tenantId) : null;
      return {
        done: false as const,
        stopped,
        provider,
        template: t,
        unit,
        restaurant: org.rows[0]?.name ?? "",
        variables: camp.variables,
        items: reserved.map((r) => ({ id: r.id, phone: decryptPII(r.phone_enc), name: r.name })),
      };
    });

    if (batch.done) {
      out.status = batch.status;
      out.deferredUntil = "deferredUntil" in batch ? (batch.deferredUntil ?? null) : null;
      return out;
    }

    const results: { id: string; ok: boolean; messageId?: string; error?: string }[] = [];
    const gap = Math.ceil(1000 / Math.max(1, deps.maxPerSecond));
    for (const item of batch.items) {
      const first = (item.name ?? "").split(" ")[0] || "there";
      const vars = Array.from({ length: batch.template.variable_count }, (_, i) =>
        i === 0 ? first : i === 1 ? batch.restaurant : (batch.variables[i] ?? "").replaceAll("{name}", first).replaceAll("{restaurant}", batch.restaurant),
      );
      try {
        const r = await batch.provider!.sendTemplate({ to: item.phone, templateName: batch.template.name, languageCode: batch.template.language, variables: vars, clientRef: item.id });
        results.push({ id: item.id, ok: true, messageId: r.providerMessageId });
      } catch (e) {
        // Retryable provider errors are failed here too; the reconcile job can requeue them.
        results.push({ id: item.id, ok: false, error: e instanceof ProviderError ? e.message : "send error" });
      }
      if (gap > 1 && batch.items.length > 1) await sleep(gap);
    }

    await withTenant(deps.db, tenantId, async (tx) => {
      for (const r of results) {
        if (r.ok) {
          await tx.query("update campaign_recipients set status = 'sent', provider_message_id = $2, sent_at = now() where id = $1 and status = 'sending'", [r.id, r.messageId]);
          out.sent++;
        } else {
          await tx.query("update campaign_recipients set status = 'failed', sent_at = now() where id = $1", [r.id]);
          await refundSpend(tx, tenantId, `refund:${r.id}`, batch.unit, campaignId);
          out.failed++;
        }
      }
    });
    if (batch.stopped) {
      out.status = "stopped_budget";
      return out;
    }
  }
}

const STATUS_RANK: Record<string, number> = { sending: 0, sent: 1, delivered: 2, read: 3, failed: 4 };

/** Apply a provider status event (delivered/read/failed + billable flag). Monotonic; refunds non-billable. */
export async function applyStatus(
  tx: Tx,
  tenantId: string,
  ev: { providerMessageId: string; status: string; at: Date; billable: boolean | null; raw: unknown },
) {
  const r = await tx.query<{ id: string; status: string; cost_micro: number; campaign_id: string }>(
    "select id, status, cost_micro, campaign_id from campaign_recipients where provider_message_id = $1 for update",
    [ev.providerMessageId],
  );
  const rec = r.rows[0];
  await tx.query("insert into message_events (tenant_id, recipient_id, provider_message_id, status, billable, at, raw) values ($1,$2,$3,$4,$5,$6,$7)", [
    tenantId,
    rec?.id ?? null,
    ev.providerMessageId,
    ev.status,
    ev.billable,
    ev.at,
    JSON.stringify(ev.raw ?? null),
  ]);
  if (!rec) {
    const jr = await tx.query<{ id: string; cost_micro: number }>("select id, cost_micro from journey_runs where provider_message_id = $1", [ev.providerMessageId]);
    if (jr.rows[0] && (ev.status === "failed" || ev.billable === false)) await refundSpend(tx, tenantId, `refund:journey:${jr.rows[0].id}`, jr.rows[0].cost_micro, null);
    return;
  }
  if ((STATUS_RANK[ev.status] ?? -1) > (STATUS_RANK[rec.status] ?? -1)) await tx.query("update campaign_recipients set status = $2 where id = $1", [rec.id, ev.status]);
  if (ev.status === "failed" || ev.billable === false) await refundSpend(tx, tenantId, `refund:${rec.id}`, rec.cost_micro, rec.campaign_id);
}

/**
 * Holdout report. Intention-to-treat: every non-suppressed guest assigned to a group counts,
 * whether or not the message was delivered, so the comparison stays randomised.
 */
export async function campaignReport(tx: Tx, id: string) {
  const c = await tx.query<{ id: string; name: string; status: string; started_at: Date | null; holdout_bps: number; spent_micro: number; estimate: unknown }>(
    "select id, name, status, started_at, holdout_bps, spent_micro, estimate from campaigns where id = $1",
    [id],
  );
  const camp = c.rows[0];
  if (!camp) throw notFound("Campaign not found");
  const s = await tx.query<{ attribution_days: number }>("select attribution_days from messaging_settings");
  const days = s.rows[0]?.attribution_days ?? 14;
  const statusCounts = await tx.query<{ status: string; n: number }>("select status, count(*)::int as n from campaign_recipients where campaign_id = $1 group by status", [id]);
  const groups = await tx.query<{ grp: string; n: number; converted: number; revenue: number }>(
    `select r.grp, count(*)::int as n,
            count(*) filter (where agg.visits > 0)::int as converted,
            coalesce(sum(agg.revenue), 0)::bigint as revenue
       from campaign_recipients r
       left join lateral (
         select count(*) as visits, sum(b.total_paise) as revenue from bills b
          where b.guest_id = r.guest_id and b.status = 'paid' and b.billed_at >= $2 and b.billed_at < $2::timestamptz + make_interval(days => $3)
       ) agg on true
      where r.campaign_id = $1 and r.status <> 'suppressed'
      group by r.grp`,
    [id, camp.started_at ?? new Date(), days],
  );
  const g = (name: string) => {
    const row = groups.rows.find((x) => x.grp === name);
    return row ? { n: row.n, converted: row.converted, revenuePaise: row.revenue } : { n: 0, converted: 0, revenuePaise: 0 };
  };
  const costPaise = microToPaise(camp.spent_micro);
  const control = g("control");
  const lift = computeLift(g("treated"), control.n > 0 ? control : null, costPaise);
  const windowEnds = camp.started_at ? new Date(camp.started_at.getTime() + days * 86_400_000) : null;
  return {
    campaign: { id: camp.id, name: camp.name, status: camp.status, startedAt: camp.started_at, holdoutBps: camp.holdout_bps },
    attributionDays: days,
    windowComplete: windowEnds ? windowEnds < new Date() : false,
    delivery: Object.fromEntries(statusCounts.rows.map((r) => [r.status, r.n])),
    costPaise,
    lift,
    holdoutWarning: holdoutWarning(camp.holdout_bps),
  };
}
