import type { Tx } from "@wapsi/db";
import { bonusFor, computeEarn, earnEntries, fraudFlags, lotExpiry } from "@wapsi/loyalty-engine";
import type { NormalizedBill } from "@wapsi/pos-adapters";
import { badRequest, notFound } from "../errors.js";
import { audit, emit } from "../lib/audit.js";
import { guestAccount, guestBalance, postTransaction, reverseTransaction, systemAccount } from "./ledger.js";
import { activeProgramForOutlet, type ActiveProgram } from "./programs.js";
import { qualifyReferral } from "./referrals.js";
import { activeMembership } from "./memberships.js";
import { grantBonus, upsertGuest } from "./guests.js";

export interface IngestContext {
  tenantId: string;
  outletId: string;
  source: string;
  actorUserId?: string | null;
  actorApiKeyId?: string | null;
  integrationId?: string | null;
  /** Consent captured at the counter alongside the bill */
  consent?: { whatsappMarketing: boolean; whatsappTransactional: boolean } | null;
  birthday?: string | null;
  /**
   * Which program version to earn under. Default: the version in force at billed_at.
   * Historical imports can opt to credit under the current program instead.
   */
  programAt?: Date | null;
  /** Record the bill and guest but credit nothing. */
  skipEarn?: boolean;
  /** Referral code entered at the counter for a new guest */
  referralCode?: string | null;
}

export interface IngestResult {
  billId: string;
  guestId: string | null;
  replayed: boolean;
  earned: number;
  bonus: number;
  balance: number | null;
  held: string | null;
  refunded: boolean;
}

/**
 * Idempotent bill ingestion: (tenant, outlet, source, external_id) is the key. Re-sending the
 * same bill never earns twice. A paid bill re-sent as refunded/cancelled reverses its points.
 */
export async function ingestBill(tx: Tx, ctx: IngestContext, bill: NormalizedBill): Promise<IngestResult> {
  if (bill.totalPaise < 0 || !Number.isSafeInteger(bill.totalPaise)) throw badRequest("invalid_amount", "Bill amount must be a whole number of paise");
  const outlet = await tx.query<{ brand_id: string }>("select brand_id from outlets where id = $1 and deleted_at is null", [ctx.outletId]);
  if (!outlet.rows[0]) throw notFound("Outlet not found");
  const brandId = outlet.rows[0].brand_id;

  let guestId: string | null = null;
  let bonus = 0;
  let isNewGuest = false;
  if (bill.guest.phone) {
    const g = await upsertGuest(tx, ctx.tenantId, {
      phone: bill.guest.phone,
      name: bill.guest.name,
      email: bill.guest.email,
      birthday: ctx.birthday ?? null,
      source: ctx.source,
      consent: ctx.consent ?? null,
      capturedBy: ctx.actorUserId ?? null,
      brandId,
      outletId: ctx.outletId,
      referralCode: ctx.referralCode ?? null,
    });
    guestId = g.guest.id;
    bonus += g.bonus;
    isNewGuest = g.created || g.guest.visit_count === 0;
  }

  const ins = await tx.query<{ id: string }>(
    `insert into bills (tenant_id, outlet_id, guest_id, source, external_id, status, channel, billed_at, total_paise, tax_paise,
                        delivery_paise, service_charge_paise, discount_paise, captured_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     on conflict (tenant_id, outlet_id, source, external_id) do nothing returning id`,
    [
      ctx.tenantId,
      ctx.outletId,
      guestId,
      ctx.source,
      bill.externalId,
      bill.status,
      bill.channel,
      bill.billedAt,
      bill.totalPaise,
      bill.taxPaise,
      bill.deliveryPaise,
      bill.serviceChargePaise,
      bill.discountPaise,
      ctx.actorUserId ?? null,
    ],
  );

  if (!ins.rowCount) {
    // Replay (or a status update for an existing bill).
    const ex = await tx.query<{ id: string; status: string; guest_id: string | null; hold_reason: string | null }>(
      "select id, status, guest_id, hold_reason from bills where outlet_id = $1 and source = $2 and external_id = $3 for update",
      [ctx.outletId, ctx.source, bill.externalId],
    );
    const e = ex.rows[0]!;
    let refunded = false;
    if (e.status === "paid" && bill.status !== "paid") {
      await refundBill(tx, ctx.tenantId, e.id, bill.status, ctx.actorUserId ?? null);
      refunded = true;
    }
    const prog = e.guest_id ? await activeProgramForOutlet(tx, ctx.outletId, new Date()) : null;
    return {
      billId: e.id,
      guestId: e.guest_id,
      replayed: true,
      earned: 0,
      bonus: 0,
      balance: prog && e.guest_id ? await guestBalance(tx, prog.programId, e.guest_id) : null,
      held: e.hold_reason,
      refunded,
    };
  }
  const billId = ins.rows[0]!.id;

  if (bill.items.length) {
    await tx.query(
      `insert into bill_items (tenant_id, bill_id, name, category, quantity, amount_paise, discounted)
       select $1, $2, * from unnest($3::text[], $4::text[], $5::numeric[], $6::bigint[], $7::boolean[])`,
      [
        ctx.tenantId,
        billId,
        bill.items.map((i) => i.name),
        bill.items.map((i) => i.category),
        bill.items.map((i) => i.quantity),
        bill.items.map((i) => i.amountPaise),
        bill.items.map((i) => i.discounted),
      ],
    );
  }

  let earned = 0;
  let held: string | null = null;
  let balance: number | null = null;
  const earnAt = ctx.programAt ?? bill.billedAt;
  const prog = ctx.skipEarn ? null : await activeProgramForOutlet(tx, ctx.outletId, earnAt);

  if (guestId && bill.status === "paid") {
    // Guest stats (lock the row: serialises concurrent bills for the same guest)
    await tx.query(
      `update guests set visit_count = visit_count + 1, total_spend_paise = total_spend_paise + $2,
         last_visit_at = greatest(coalesce(last_visit_at, $3), $3), first_seen_at = least(first_seen_at, $3) where id = $1`,
      [guestId, bill.totalPaise, bill.billedAt],
    );

    if (prog) {
      const recent = await tx.query<{ total_paise: number; billed_at: Date }>(
        `select total_paise, billed_at from bills where guest_id = $1 and outlet_id = $2 and id <> $3 and status = 'paid'
           and billed_at > $4::timestamptz - interval '1 hour' and billed_at <= $4::timestamptz + interval '1 hour'`,
        [guestId, ctx.outletId, billId, bill.billedAt],
      );
      const flags = fraudFlags(
        prog.rules,
        recent.rows.map((r) => ({ totalPaise: r.total_paise, billedAt: r.billed_at })),
        { totalPaise: bill.totalPaise, billedAt: bill.billedAt },
      );
      if (flags.length) {
        held = flags.join(",");
        await tx.query("update bills set hold_reason = $2 where id = $1", [billId, held]);
        await audit(tx, ctx.tenantId, { actorUserId: ctx.actorUserId, actorApiKeyId: ctx.actorApiKeyId, action: "bill.held", entity: "bill", entityId: billId, data: { flags } });
      } else {
        const c = await creditBill(tx, { tenantId: ctx.tenantId, prog, guestId, billId, bill, earnAt, actorUserId: ctx.actorUserId ?? null, isNewGuest });
        earned = c.earned;
        bonus += c.bonus;
      }
      balance = await guestBalance(tx, prog.programId, guestId);
    }
  }

  if (ctx.integrationId)
    await tx.query("update integrations set last_bill_at = greatest(coalesce(last_bill_at, now()), now()), bills_received = bills_received + 1 where id = $1", [
      ctx.integrationId,
    ]);
  await emit(tx, ctx.tenantId, "bill.ingested", { billId, guestId, earned, outletId: ctx.outletId });
  return { billId, guestId, replayed: false, earned, bonus, balance, held, refunded: false };
}

/**
 * Credit points for a paid bill (shared by live ingestion and manager release of a held bill).
 * Idempotent: the earn is keyed on the bill.
 */
export async function creditBill(
  tx: Tx,
  a: { tenantId: string; prog: ActiveProgram; guestId: string; billId: string; bill: Pick<NormalizedBill, "totalPaise" | "taxPaise" | "deliveryPaise" | "serviceChargePaise" | "items" | "billedAt">; earnAt: Date; actorUserId: string | null; isNewGuest: boolean },
): Promise<{ earned: number; bonus: number }> {
  const { prog, guestId, billId, bill } = a;
  const standing = await tx.query<{ spend: number; visits: number }>(
    `select coalesce(sum(eligible_paise),0)::bigint as spend, count(*)::int as visits from bills
      where guest_id = $1 and status = 'paid' and (hold_reason is null or review_status = 'released') and billed_at > $2::timestamptz - make_interval(days => $3) and id <> $4`,
    [guestId, bill.billedAt, prog.rules.tierWindowDays, billId],
  );
  const result = computeEarn(
    prog.rules,
    { totalPaise: bill.totalPaise, taxPaise: bill.taxPaise, deliveryPaise: bill.deliveryPaise, serviceChargePaise: bill.serviceChargePaise, items: bill.items },
    { rollingSpendPaise: standing.rows[0]!.spend, rollingVisits: standing.rows[0]!.visits },
  );
  await tx.query("update bills set eligible_paise = $2 where id = $1", [billId, result.eligiblePaise]);
  // Prepaid members earn faster (plan multiplier), applied after the program's own tier maths.
  const member = await activeMembership(tx, guestId);
  if (member && member.points_multiplier_bps > 10000 && result.units > 0) result.units = Math.floor((result.units * member.points_multiplier_bps) / 10000);
  let earned = 0;
  let bonus = 0;
  if (result.units > 0) {
    const g = await guestAccount(tx, a.tenantId, prog.programId, guestId);
    const issued = await systemAccount(tx, a.tenantId, prog.programId, "issued");
    const r = await postTransaction(tx, {
      tenantId: a.tenantId,
      programId: prog.programId,
      kind: "earn",
      idempotencyKey: `bill:${billId}:earn`,
      entries: earnEntries(g, issued, result.units),
      units: result.units,
      guestId,
      billId,
      programVersionId: prog.versionId,
      expiresAt: lotExpiry(prog.rules, a.earnAt),
      actorUserId: a.actorUserId,
    });
    if (!r.replayed) earned = result.units;
  }
  if (a.isNewGuest) bonus += await grantBonus(tx, a.tenantId, prog.programId, prog.versionId, guestId, "firstVisit", bonusFor(prog.rules, "firstVisit"), prog.rules);
  bonus += await qualifyReferral(tx, a.tenantId, prog, guestId, billId, bill.totalPaise);
  return { earned, bonus };
}

/** Manager decision on a bill held by fraud checks. Release credits it; reject keeps it uncredited. Audited. */
export async function reviewHeldBill(tx: Tx, tenantId: string, billId: string, decision: "release" | "reject", actor: string | null) {
  const r = await tx.query<{ id: string; outlet_id: string; guest_id: string | null; status: string; hold_reason: string | null; review_status: string | null; billed_at: Date; total_paise: number; tax_paise: number; delivery_paise: number; service_charge_paise: number }>(
    "select id, outlet_id, guest_id, status, hold_reason, review_status, billed_at, total_paise, tax_paise, delivery_paise, service_charge_paise from bills where id = $1 for update",
    [billId],
  );
  const b = r.rows[0];
  if (!b) throw notFound("Bill not found");
  if (!b.hold_reason) throw badRequest("not_held", "This bill isn't on hold");
  if (b.review_status) return { decision: b.review_status, earned: 0, alreadyReviewed: true };
  let earned = 0;
  if (decision === "release" && b.guest_id && b.status === "paid") {
    const prog = await activeProgramForOutlet(tx, b.outlet_id, b.billed_at);
    if (prog) {
      const items = await tx.query<{ name: string; category: string | null; quantity: number; amount_paise: number; discounted: boolean }>("select name, category, quantity, amount_paise, discounted from bill_items where bill_id = $1", [billId]);
      const c = await creditBill(tx, {
        tenantId,
        prog,
        guestId: b.guest_id,
        billId,
        bill: { totalPaise: b.total_paise, taxPaise: b.tax_paise, deliveryPaise: b.delivery_paise, serviceChargePaise: b.service_charge_paise, billedAt: b.billed_at, items: items.rows.map((i) => ({ name: i.name, category: i.category, quantity: i.quantity, amountPaise: i.amount_paise, discounted: i.discounted })) },
        earnAt: b.billed_at,
        actorUserId: actor,
        isNewGuest: false,
      });
      earned = c.earned;
    }
  }
  await tx.query("update bills set review_status = $2, reviewed_by = $3, reviewed_at = now() where id = $1", [billId, decision === "release" ? "released" : "rejected", actor]);
  await audit(tx, tenantId, { actorUserId: actor, action: `bill.${decision}`, entity: "bill", entityId: billId, data: { holdReason: b.hold_reason, earned } });
  return { decision: decision === "release" ? "released" : "rejected", earned, alreadyReviewed: false };
}

/** Mark a bill refunded/cancelled and reverse the points it earned (once). */
export async function refundBill(tx: Tx, tenantId: string, billId: string, status: "refunded" | "cancelled", actor: string | null) {
  const b = await tx.query<{ id: string; status: string; guest_id: string | null; total_paise: number }>(
    "select id, status, guest_id, total_paise from bills where id = $1 for update",
    [billId],
  );
  const bill = b.rows[0];
  if (!bill) throw notFound("Bill not found");
  if (bill.status !== "paid") return { reversed: 0, shortfall: 0, alreadyRefunded: true };
  await tx.query("update bills set status = $2 where id = $1", [billId, status]);
  if (bill.guest_id)
    await tx.query("update guests set total_spend_paise = greatest(total_spend_paise - $2, 0), visit_count = greatest(visit_count - 1, 0) where id = $1", [
      bill.guest_id,
      bill.total_paise,
    ]);
  const earns = await tx.query<{ id: string; units: number }>(
    `select t.id, t.units from ledger_transactions t
      where t.bill_id = $1 and t.kind = 'earn'
        and not exists (select 1 from ledger_transactions r where r.reverses_txn_id = t.id)`,
    [billId],
  );
  let reversed = 0;
  let shortfall = 0;
  for (const e of earns.rows) {
    const r = await reverseTransaction(tx, tenantId, e.id, actor, `bill ${status}`);
    reversed += e.units - r.shortfall;
    shortfall += r.shortfall;
  }
  await audit(tx, tenantId, { actorUserId: actor, action: `bill.${status}`, entity: "bill", entityId: billId, data: { reversed, shortfall } });
  return { reversed, shortfall, alreadyRefunded: false };
}
