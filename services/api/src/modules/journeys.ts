import type { Db, Tx } from "@wapsi/db";
import { decryptPII, withTenant } from "@wapsi/db";
import { assignGroup, inQuietHours, suppressionReason, unitCostMicro } from "@wapsi/messaging";
import { badRequest } from "../errors.js";
import { audit } from "../lib/audit.js";
import type { DispatchDeps } from "./campaigns.js";
import { rateFor } from "./campaigns.js";
import { getSettings, policyFrom, refundSpend, reserveSpend } from "./spend.js";
import { getTemplateRow } from "./templates.js";

export type JourneyKind = "welcome" | "birthday" | "winback_30" | "winback_60" | "winback_90";
export const JOURNEY_KINDS: JourneyKind[] = ["welcome", "birthday", "winback_30", "winback_60", "winback_90"];

/** Journeys keep a small holdout too, so their effect can be measured (ADR-006). */
const JOURNEY_HOLDOUT_BPS = 1000;

export async function listJourneys(tx: Tx) {
  return (await tx.query("select id, kind, template_id, enabled, config from journeys order by kind")).rows;
}

export async function upsertJourney(tx: Tx, tenantId: string, kind: JourneyKind, input: { templateId: string | null; enabled: boolean; config?: Record<string, unknown> }, actor: string | null) {
  if (!JOURNEY_KINDS.includes(kind)) throw badRequest("invalid_journey", "Unknown journey");
  if (input.enabled) {
    if (!input.templateId) throw badRequest("template_required", "Choose a message template");
    const t = await getTemplateRow(tx, input.templateId);
    if (t.status !== "approved") throw badRequest("template_not_approved", "The template must be approved first");
  }
  const r = await tx.query(
    `insert into journeys (tenant_id, kind, template_id, enabled, config) values ($1,$2,$3,$4,$5)
     on conflict (tenant_id, kind) do update set template_id = excluded.template_id, enabled = excluded.enabled, config = excluded.config returning *`,
    [tenantId, kind, input.templateId, input.enabled, JSON.stringify(input.config ?? {})],
  );
  await audit(tx, tenantId, { actorUserId: actor, action: `journey.${input.enabled ? "enable" : "disable"}`, entity: "journey", entityId: kind });
  return r.rows[0];
}

/** Guests due for each journey today (IST), with the run key that makes each send happen once. */
async function dueGuests(tx: Tx, kind: JourneyKind, config: Record<string, unknown>, now: Date): Promise<{ guestId: string; runKey: string }[]> {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const year = ist.getUTCFullYear();
  if (kind === "welcome") {
    const r = await tx.query<{ id: string }>("select id from guests where erased_at is null and created_at > $1::timestamptz - interval '2 days'", [now]);
    return r.rows.map((g) => ({ guestId: g.id, runKey: "once" }));
  }
  if (kind === "birthday") {
    const daysEarly = Number(config.daysEarly ?? 0);
    const target = new Date(ist.getTime() + daysEarly * 86_400_000);
    const mmdd = `${String(target.getUTCMonth() + 1).padStart(2, "0")}-${String(target.getUTCDate()).padStart(2, "0")}`;
    const r = await tx.query<{ id: string }>("select id from guests where erased_at is null and birthday = $1", [mmdd]);
    return r.rows.map((g) => ({ guestId: g.id, runKey: `birthday:${target.getUTCFullYear()}` }));
  }
  const days = Number(kind.split("_")[1]);
  // Guests whose last visit was exactly `days` ago (IST day), so each lapse triggers once.
  const r = await tx.query<{ id: string; last_visit_at: Date }>(
    `select id, last_visit_at from guests where erased_at is null and last_visit_at is not null
       and (last_visit_at at time zone 'Asia/Kolkata')::date = (($1::timestamptz at time zone 'Asia/Kolkata')::date - $2::int)`,
    [now, days],
  );
  return r.rows.map((g) => ({ guestId: g.id, runKey: `${kind}:${g.last_visit_at.toISOString().slice(0, 10)}:${year}` }));
}

/** Daily (and on-enrol) journey runner for one tenant. Idempotent via journey_runs unique key. */
export async function runJourneys(deps: DispatchDeps, tenantId: string): Promise<{ sent: number; held: number; suppressed: number; skippedBudget: number }> {
  const now = (deps.now ?? (() => new Date()))();
  const stats = { sent: 0, held: 0, suppressed: 0, skippedBudget: 0 };
  const plan = await withTenant(deps.db, tenantId, async (tx) => {
    const s = await getSettings(tx, tenantId);
    if (inQuietHours(policyFrom(s), now)) return null;
    const js = await tx.query<{ id: string; kind: JourneyKind; template_id: string; config: Record<string, unknown> }>(
      "select id, kind, template_id, config from journeys where enabled",
    );
    const work: { journeyId: string; kind: JourneyKind; templateId: string; guestId: string; runKey: string }[] = [];
    for (const j of js.rows) for (const d of await dueGuests(tx, j.kind, j.config, now)) work.push({ journeyId: j.id, kind: j.kind, templateId: j.template_id, ...d });
    return work;
  });
  if (!plan) return stats;

  for (const w of plan) {
    const prepared = await withTenant(deps.db, tenantId, async (tx) => {
      const claim = await tx.query<{ id: string }>(
        "insert into journey_runs (tenant_id, journey_id, guest_id, run_key, status) values ($1,$2,$3,$4,'pending') on conflict do nothing returning id",
        [tenantId, w.journeyId, w.guestId, w.runKey],
      );
      if (!claim.rowCount) return null; // already handled
      const runId = claim.rows[0]!.id;
      const t = await getTemplateRow(tx, w.templateId);
      const s = await getSettings(tx, tenantId);
      const policy = policyFrom(s);
      const purpose = t.category === "marketing" ? "marketing" : "transactional";
      const c = await tx.query<{ status: string }>(
        "select status from guest_consents where guest_id = $1 and channel = 'whatsapp' and purpose = $2 order by created_at desc, id desc limit 1",
        [w.guestId, purpose],
      );
      const recent = await tx.query<{ n: number }>(
        `select (select count(*) from campaign_recipients r join campaigns c on c.id = r.campaign_id join templates t on t.id = c.template_id
                  where r.guest_id = $1 and t.category = 'marketing' and r.status in ('sent','delivered','read') and r.sent_at > now() - make_interval(days => $2))
              + (select count(*) from journey_runs where guest_id = $1 and status in ('sent','delivered','read') and created_at > now() - make_interval(days => $2)) as n`,
        [w.guestId, policy.frequencyWindowDays],
      );
      const reason = suppressionReason(
        policy,
        { consented: c.rows[0]?.status === "granted", optedOut: c.rows[0]?.status === "revoked", recentMarketingSends: Array.from({ length: Number(recent.rows[0]!.n) }, () => now) },
        t.category,
        now,
      );
      if (reason) {
        await tx.query("update journey_runs set status = $2 where id = $1", [runId, `suppressed:${reason}`]);
        return { kind: "suppressed" as const };
      }
      const grp = assignGroup(`${w.journeyId}:${w.runKey}`, w.guestId, JOURNEY_HOLDOUT_BPS);
      if (grp === "control") {
        await tx.query("update journey_runs set status = 'holdout', grp = 'control' where id = $1", [runId]);
        return { kind: "held" as const };
      }
      const card = await rateFor(tx, t.category, now);
      const unit = unitCostMicro(card);
      const k = await reserveSpend(tx, tenantId, [`journey:${runId}`], unit, { rateCardId: card.id });
      if (!k) {
        await tx.query("update journey_runs set status = 'skipped_budget' where id = $1", [runId]);
        return { kind: "budget" as const };
      }
      await tx.query("update journey_runs set status = 'sending', cost_micro = $2 where id = $1", [runId, unit]);
      const g = await tx.query<{ phone_enc: string; name: string | null }>("select phone_enc, name from guests where id = $1", [w.guestId]);
      const org = await tx.query<{ name: string }>("select name from organizations where id = $1", [tenantId]);
      return {
        kind: "send" as const,
        runId,
        unit,
        provider: await deps.providerFor(tx, tenantId),
        template: t,
        phone: decryptPII(g.rows[0]!.phone_enc),
        first: (g.rows[0]!.name ?? "").split(" ")[0] || "there",
        restaurant: org.rows[0]?.name ?? "",
      };
    });
    if (!prepared) continue;
    if (prepared.kind === "suppressed") stats.suppressed++;
    else if (prepared.kind === "held") stats.held++;
    else if (prepared.kind === "budget") stats.skippedBudget++;
    else {
      const vars = [prepared.first, prepared.restaurant].slice(0, prepared.template.variable_count);
      let messageId: string | null = null;
      try {
        messageId = (await prepared.provider.sendTemplate({ to: prepared.phone, templateName: prepared.template.name, languageCode: prepared.template.language, variables: vars, clientRef: `journey:${prepared.runId}` })).providerMessageId;
      } catch {
        messageId = null;
      }
      await withTenant(deps.db, tenantId, async (tx) => {
        if (messageId) {
          await tx.query("update journey_runs set status = 'sent', provider_message_id = $2 where id = $1", [prepared.runId, messageId]);
          stats.sent++;
        } else {
          await tx.query("update journey_runs set status = 'failed' where id = $1", [prepared.runId]);
          await refundSpend(tx, tenantId, `refund:journey:${prepared.runId}`, prepared.unit, null);
        }
      });
    }
  }
  return stats;
}
