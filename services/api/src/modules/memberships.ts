import type { Tx } from "@wapsi/db";
import { conflict, notFound } from "../errors.js";
import { audit, emit } from "../lib/audit.js";

export interface MembershipPlan { id: string; name: string; price_paise: number; duration_days: number; discount_bps: number; points_multiplier_bps: number; perks: string; active: boolean }

export async function listPlans(tx: Tx) {
  return (
    await tx.query<MembershipPlan & { active_members: number; revenue: number }>(
      `select p.*, (select count(distinct m.guest_id)::int from guest_memberships m where m.plan_id = p.id and m.status = 'active' and m.starts_at <= now() and m.ends_at > now()) as active_members,
              (select coalesce(sum(paid_paise),0)::bigint from guest_memberships m where m.plan_id = p.id) as revenue
         from membership_plans p order by p.price_paise`,
    )
  ).rows;
}

export async function savePlan(tx: Tx, tenantId: string, i: { id?: string; name: string; pricePaise: number; durationDays: number; discountBps: number; pointsMultiplierBps: number; perks: string; active?: boolean }, actor: string | null) {
  const r = i.id
    ? await tx.query<MembershipPlan>(
        "update membership_plans set name=$2, price_paise=$3, duration_days=$4, discount_bps=$5, points_multiplier_bps=$6, perks=$7, active=$8 where id=$1 returning *",
        [i.id, i.name, i.pricePaise, i.durationDays, i.discountBps, i.pointsMultiplierBps, i.perks, i.active ?? true],
      )
    : await tx.query<MembershipPlan>(
        "insert into membership_plans (tenant_id, name, price_paise, duration_days, discount_bps, points_multiplier_bps, perks) values ($1,$2,$3,$4,$5,$6,$7) returning *",
        [tenantId, i.name, i.pricePaise, i.durationDays, i.discountBps, i.pointsMultiplierBps, i.perks],
      );
  if (!r.rows[0]) throw notFound("Plan not found");
  await audit(tx, tenantId, { actorUserId: actor, action: i.id ? "membership_plan.update" : "membership_plan.create", entity: "membership_plan", entityId: r.rows[0].id });
  return r.rows[0];
}

/** The guest's current membership, if any (latest-ending active one). */
export async function activeMembership(tx: Tx, guestId: string) {
  const r = await tx.query<{ id: string; plan_id: string; name: string; ends_at: Date; discount_bps: number; points_multiplier_bps: number; perks: string }>(
    `select m.id, m.plan_id, p.name, m.ends_at, p.discount_bps, p.points_multiplier_bps, p.perks from guest_memberships m join membership_plans p on p.id = m.plan_id
      where m.guest_id = $1 and m.status = 'active' and m.starts_at <= now() and m.ends_at > now() order by m.ends_at desc limit 1`,
    [guestId],
  );
  return r.rows[0] ?? null;
}

/** Sell or renew at the counter. Renewal extends from the current end date, so no paid days are lost. Idempotent. */
export async function sellMembership(tx: Tx, tenantId: string, i: { planId: string; guestId: string; outletId: string; paymentMethod: "cash" | "upi" | "card"; idempotencyKey: string }, actor: string | null) {
  const prior = await tx.query("select * from guest_memberships where idempotency_key = $1", [i.idempotencyKey]);
  if (prior.rows[0]) return { membership: prior.rows[0], replayed: true };
  const p = await tx.query<MembershipPlan>("select * from membership_plans where id = $1", [i.planId]);
  const plan = p.rows[0];
  if (!plan) throw notFound("Plan not found");
  if (!plan.active) throw conflict("plan_inactive", "This plan isn't on sale");
  await tx.query("select id from guests where id = $1 for update", [i.guestId]);
  const cur = await activeMembership(tx, i.guestId);
  const starts = cur && cur.plan_id === plan.id ? new Date(cur.ends_at) : new Date();
  const ends = new Date(starts.getTime() + plan.duration_days * 86_400_000);
  const r = await tx.query(
    `insert into guest_memberships (tenant_id, plan_id, guest_id, outlet_id, starts_at, ends_at, paid_paise, payment_method, sold_by, idempotency_key)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
    [tenantId, plan.id, i.guestId, i.outletId, starts, ends, plan.price_paise, i.paymentMethod, actor, i.idempotencyKey],
  );
  await audit(tx, tenantId, { actorUserId: actor, action: "membership.sell", entity: "guest", entityId: i.guestId, data: { plan: plan.name, paid: plan.price_paise } });
  await emit(tx, tenantId, "membership.sold", { guestId: i.guestId, planId: plan.id });
  return { membership: r.rows[0], replayed: false, renewed: Boolean(cur && cur.plan_id === plan.id) };
}

export async function membershipOverview(tx: Tx) {
  const s = await tx.query<{ active: number; revenue_30: number; expiring_14: number }>(
    `select (select count(distinct guest_id)::int from guest_memberships where status = 'active' and starts_at <= now() and ends_at > now()) as active,
            (select coalesce(sum(paid_paise),0)::bigint from guest_memberships where created_at > now() - interval '30 days') as revenue_30,
            (select count(*)::int from guest_memberships where status = 'active' and ends_at between now() and now() + interval '14 days') as expiring_14`,
  );
  const recent = await tx.query(
    `select m.id, m.starts_at, m.ends_at, m.paid_paise, m.payment_method, m.created_at, p.name as plan_name, g.id as guest_id, g.name as guest_name, g.phone_last4
       from guest_memberships m join membership_plans p on p.id = m.plan_id join guests g on g.id = m.guest_id order by m.created_at desc limit 20`,
  );
  return { ...s.rows[0]!, recent: recent.rows };
}
