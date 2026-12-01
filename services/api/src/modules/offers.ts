import type { Tx } from "@wapsi/db";
import { AppError, badRequest, conflict, notFound } from "../errors.js";
import { audit } from "../lib/audit.js";

// ------------------------------------------------------------------ rewards catalogue

export interface RewardItem { id: string; name: string; description: string; emoji: string; cost_units: number; value_paise: number; active: boolean; sort: number }

export async function listRewardItems(tx: Tx, activeOnly = false) {
  const r = await tx.query<RewardItem & { redeemed: number }>(
    `select r.*, (select count(*)::int from redemptions d where d.reward_item_id = r.id and d.status = 'confirmed') as redeemed
       from reward_items r ${activeOnly ? "where r.active" : ""} order by r.sort, r.cost_units`,
  );
  return r.rows;
}

export async function saveRewardItem(tx: Tx, tenantId: string, input: { id?: string; name: string; description?: string; emoji?: string; costUnits: number; valuePaise: number; active?: boolean }, actor: string | null) {
  const r = input.id
    ? await tx.query<RewardItem>(
        "update reward_items set name = $2, description = $3, emoji = $4, cost_units = $5, value_paise = $6, active = $7 where id = $1 returning *",
        [input.id, input.name, input.description ?? "", input.emoji ?? "🎁", input.costUnits, input.valuePaise, input.active ?? true],
      )
    : await tx.query<RewardItem>("insert into reward_items (tenant_id, name, description, emoji, cost_units, value_paise) values ($1,$2,$3,$4,$5,$6) returning *", [
        tenantId,
        input.name,
        input.description ?? "",
        input.emoji ?? "🎁",
        input.costUnits,
        input.valuePaise,
      ]);
  if (!r.rows[0]) throw notFound("Reward not found");
  await audit(tx, tenantId, { actorUserId: actor, action: input.id ? "reward_item.update" : "reward_item.create", entity: "reward_item", entityId: r.rows[0].id });
  return r.rows[0];
}

// ------------------------------------------------------------------ offers

export interface OfferRow {
  id: string;
  code: string;
  title: string;
  kind: "percent" | "flat" | "free_item";
  percent_bps: number | null;
  flat_paise: number | null;
  free_item: string | null;
  max_discount_paise: number | null;
  min_bill_paise: number;
  starts_at: Date;
  ends_at: Date | null;
  per_guest_limit: number;
  total_limit: number | null;
  uses: number;
  active: boolean;
}

export interface OfferInput {
  code: string;
  title: string;
  kind: OfferRow["kind"];
  percentBps?: number;
  flatPaise?: number;
  freeItem?: string;
  maxDiscountPaise?: number;
  minBillPaise?: number;
  startsAt?: string;
  endsAt?: string | null;
  perGuestLimit?: number;
  totalLimit?: number | null;
}

export async function listOffers(tx: Tx) {
  const r = await tx.query<OfferRow & { discount_total: number; revenue: number }>(
    `select o.*, coalesce(sum(r.discount_paise),0)::bigint as discount_total, coalesce(sum(r.bill_total_paise),0)::bigint as revenue
       from offers o left join offer_redemptions r on r.offer_id = o.id group by o.id order by o.created_at desc`,
  );
  return r.rows;
}

export async function createOffer(tx: Tx, tenantId: string, i: OfferInput, actor: string | null) {
  const code = i.code.trim().toUpperCase();
  if (!/^[A-Z0-9]{3,16}$/.test(code)) throw badRequest("invalid_code", "Codes are 3–16 letters or numbers, e.g. WELCOME10");
  if (i.kind === "percent" && !i.percentBps) throw badRequest("invalid_offer", "Enter the percentage");
  if (i.kind === "flat" && !i.flatPaise) throw badRequest("invalid_offer", "Enter the amount off");
  if (i.kind === "free_item" && !i.freeItem?.trim()) throw badRequest("invalid_offer", "Name the free item");
  const r = await tx.query<OfferRow>(
    `insert into offers (tenant_id, code, title, kind, percent_bps, flat_paise, free_item, max_discount_paise, min_bill_paise, starts_at, ends_at, per_guest_limit, total_limit, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,coalesce($10, now()),$11,$12,$13,$14)
     on conflict (tenant_id, code) do nothing returning *`,
    [
      tenantId,
      code,
      i.title,
      i.kind,
      i.kind === "percent" ? i.percentBps : null,
      i.kind === "flat" ? i.flatPaise : null,
      i.kind === "free_item" ? i.freeItem!.trim() : null,
      i.maxDiscountPaise ?? null,
      i.minBillPaise ?? 0,
      i.startsAt ?? null,
      i.endsAt ?? null,
      i.perGuestLimit ?? 1,
      i.totalLimit ?? null,
      actor,
    ],
  );
  if (!r.rows[0]) throw conflict("code_exists", "That code is already used");
  await audit(tx, tenantId, { actorUserId: actor, action: "offer.create", entity: "offer", entityId: r.rows[0].id, data: { code } });
  return r.rows[0];
}

export async function setOfferActive(tx: Tx, tenantId: string, id: string, active: boolean, actor: string | null) {
  const r = await tx.query("update offers set active = $2 where id = $1", [id, active]);
  if (!r.rowCount) throw notFound("Offer not found");
  await audit(tx, tenantId, { actorUserId: actor, action: active ? "offer.activate" : "offer.pause", entity: "offer", entityId: id });
}

/** Pure discount maths so the counter preview and the recorded use always agree. */
export function discountFor(o: Pick<OfferRow, "kind" | "percent_bps" | "flat_paise" | "max_discount_paise">, billPaise: number): number {
  let d = 0;
  if (o.kind === "percent") d = Math.floor((billPaise * (o.percent_bps ?? 0)) / 10000);
  else if (o.kind === "flat") d = o.flat_paise ?? 0;
  if (o.max_discount_paise) d = Math.min(d, o.max_discount_paise);
  return Math.max(0, Math.min(d, billPaise));
}

/**
 * Validate and record an offer use at the counter. Idempotent per key; enforces the date window,
 * minimum bill, per-guest and total limits. The offer row is locked so limits hold under concurrency.
 */
export async function applyOffer(
  tx: Tx,
  tenantId: string,
  i: { code: string; outletId: string; billTotalPaise: number; guestId: string | null; idempotencyKey: string; preview?: boolean },
  actor: string | null,
) {
  const prior = await tx.query<{ discount_paise: number; offer_id: string }>("select discount_paise, offer_id from offer_redemptions where idempotency_key = $1", [i.idempotencyKey]);
  if (prior.rows[0]) {
    const o = await tx.query<OfferRow>("select * from offers where id = $1", [prior.rows[0].offer_id]);
    return { offer: o.rows[0]!, discountPaise: prior.rows[0].discount_paise, replayed: true };
  }
  const r = await tx.query<OfferRow>(`select * from offers where code = $1 ${i.preview ? "" : "for update"}`, [i.code.trim().toUpperCase()]);
  const o = r.rows[0];
  const refuse = (code: string, msg: string) => new AppError(422, code, msg);
  if (!o || !o.active) throw refuse("offer_invalid", "That code isn't valid");
  const now = new Date();
  if (o.starts_at > now) throw refuse("offer_not_started", "This offer hasn't started yet");
  if (o.ends_at && o.ends_at <= now) throw refuse("offer_expired", "This offer has ended");
  if (i.billTotalPaise < o.min_bill_paise) throw refuse("offer_min_bill", `Needs a bill of at least ₹${Math.round(o.min_bill_paise / 100)}`);
  if (o.total_limit !== null && o.uses >= o.total_limit) throw refuse("offer_used_up", "This offer has been fully used");
  if (i.guestId) {
    const used = await tx.query<{ n: number }>("select count(*)::int as n from offer_redemptions where offer_id = $1 and guest_id = $2", [o.id, i.guestId]);
    if (used.rows[0]!.n >= o.per_guest_limit) throw refuse("offer_guest_limit", "This guest has already used this offer");
  } else if (o.per_guest_limit === 1 && o.total_limit === null) {
    throw refuse("offer_needs_guest", "Add the guest's mobile number to use this offer");
  }
  const discountPaise = discountFor(o, i.billTotalPaise);
  if (i.preview) return { offer: o, discountPaise, replayed: false };
  await tx.query(
    "insert into offer_redemptions (tenant_id, offer_id, guest_id, outlet_id, bill_total_paise, discount_paise, idempotency_key, applied_by) values ($1,$2,$3,$4,$5,$6,$7,$8)",
    [tenantId, o.id, i.guestId, i.outletId, i.billTotalPaise, discountPaise, i.idempotencyKey, actor],
  );
  await tx.query("update offers set uses = uses + 1 where id = $1", [o.id]);
  return { offer: o, discountPaise, replayed: false };
}
