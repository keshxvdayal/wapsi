import type { Db, Tx } from "@wapsi/db";
import { withTenant } from "@wapsi/db";
import { computeGst, financialYear, invoiceNumber, isValidGstin, parseEntitlements, prorate, stateFromGstin, type Entitlements } from "@wapsi/billing";
import { createHmac, timingSafeEqual } from "node:crypto";
import { AppError, badRequest, conflict, notFound, paymentRequired } from "../errors.js";
import { audit } from "../lib/audit.js";
import { nextInvoiceSeq } from "../db/system.js";
import type { ApiConfig } from "../config.js";

export interface CurrentPlan {
  subscriptionId: string;
  planCode: string;
  planName: string;
  status: string;
  interval: "month" | "year";
  outlets: number;
  periodStart: Date;
  periodEnd: Date;
  cancelAtPeriodEnd: boolean;
  monthlyPaise: number;
  annualPaise: number;
  entitlements: Entitlements;
}

export async function currentPlan(tx: Tx): Promise<CurrentPlan> {
  const r = await tx.query<{
    id: string; code: string; name: string; status: string; billing_interval: "month" | "year"; outlets: number;
    current_period_start: Date; current_period_end: Date; cancel_at_period_end: boolean; monthly_paise: number; annual_paise: number; entitlements: Record<string, unknown>;
  }>(
    `select s.id, p.code, p.name, s.status, s.billing_interval, s.outlets, s.current_period_start, s.current_period_end, s.cancel_at_period_end,
            p.monthly_paise, p.annual_paise, p.entitlements
       from subscriptions s join plans p on p.id = s.plan_id where s.status in ('active','paused','past_due') limit 1`,
  );
  const s = r.rows[0];
  if (!s) throw notFound("No active subscription");
  return {
    subscriptionId: s.id, planCode: s.code, planName: s.name, status: s.status, interval: s.billing_interval, outlets: s.outlets,
    periodStart: s.current_period_start, periodEnd: s.current_period_end, cancelAtPeriodEnd: s.cancel_at_period_end,
    monthlyPaise: s.monthly_paise, annualPaise: s.annual_paise, entitlements: parseEntitlements(s.entitlements),
  };
}

export async function requireFeature(tx: Tx, key: "campaigns" | "journeys" | "liftReports" | "apiAccess" | "csvImport") {
  const p = await currentPlan(tx);
  if (!p.entitlements[key]) throw paymentRequired(`This isn't included in the ${p.planName} plan. Your data stays as it is.`, { feature: key, plan: p.planCode });
}

export async function requireOutletCapacity(tx: Tx) {
  const p = await currentPlan(tx);
  const n = await tx.query<{ n: number }>("select count(*)::int as n from outlets where deleted_at is null");
  const max = p.entitlements.maxOutlets;
  if (max !== null && n.rows[0]!.n >= max) throw paymentRequired(`Your plan includes ${max} outlet${max === 1 ? "" : "s"}. Upgrade to add more.`, { plan: p.planCode });
}

function periodPrice(plan: { monthly_paise: number; annual_paise: number }, interval: "month" | "year", outlets: number) {
  return (interval === "year" ? plan.annual_paise : plan.monthly_paise) * outlets;
}

/**
 * Change plan / interval / outlet count. Upgrades charge the prorated difference now;
 * downgrades credit it (applied to the next invoice) and never delete data.
 */
export async function changePlan(
  db: Db,
  cfg: ApiConfig,
  tenantId: string,
  input: { planCode: string; interval: "month" | "year"; outlets: number; gstin?: string | null; dryRun?: boolean; paymentId?: string | null },
  actor: string | null,
) {
  if (input.gstin && !isValidGstin(input.gstin)) throw badRequest("invalid_gstin", "That GSTIN doesn't look right");
  return withTenant(db, tenantId, async (tx) => {
    const cur = await currentPlan(tx);
    const p = await tx.query<{ id: string; code: string; name: string; monthly_paise: number; annual_paise: number; entitlements: Record<string, unknown> }>(
      "select id, code, name, monthly_paise, annual_paise, entitlements from plans where code = $1 and active",
      [input.planCode],
    );
    const plan = p.rows[0];
    if (!plan) throw notFound("Plan not found");
    const outletCount = (await tx.query<{ n: number }>("select count(*)::int as n from outlets where deleted_at is null")).rows[0]!.n;
    const ent = parseEntitlements(plan.entitlements);
    if (ent.maxOutlets !== null && outletCount > ent.maxOutlets)
      throw conflict("too_many_outlets", `This plan allows ${ent.maxOutlets} outlet(s); you have ${outletCount}. Nothing will be deleted. Archive outlets first or choose a bigger plan.`);
    const billableOutlets = Math.max(input.outlets, outletCount, 1);

    const now = new Date();
    const fromPrice = periodPrice({ monthly_paise: cur.monthlyPaise, annual_paise: cur.annualPaise }, cur.interval, cur.outlets);
    const intervalChanged = cur.interval !== input.interval;
    let chargePaise: number;
    let periodStart = cur.periodStart;
    let periodEnd = cur.periodEnd;
    if (intervalChanged || cur.monthlyPaise === 0) {
      // New billing period starts today; unused time on the old plan is credited.
      const credit = prorate(fromPrice, 0, cur.periodStart, cur.periodEnd, now);
      chargePaise = periodPrice(plan, input.interval, billableOutlets) + credit;
      periodStart = now;
      periodEnd = new Date(now);
      if (input.interval === "year") periodEnd.setUTCFullYear(periodEnd.getUTCFullYear() + 1);
      else periodEnd.setUTCMonth(periodEnd.getUTCMonth() + 1);
    } else {
      chargePaise = prorate(fromPrice, periodPrice(plan, input.interval, billableOutlets), cur.periodStart, cur.periodEnd, now);
    }

    if (input.dryRun) {
      const org = await tx.query<{ state_code: string | null; gstin: string | null }>("select state_code, gstin from organizations where id = $1", [tenantId]);
      const customerState = input.gstin ? stateFromGstin(input.gstin) : (org.rows[0]?.state_code ?? cfg.supplierStateCode);
      const gst = computeGst({ lines: [{ description: "plan", amountPaise: Math.max(0, chargePaise), sac: cfg.gstSac }], supplierState: cfg.supplierStateCode, customerState, gstRateBps: 1800 });
      return { plan: plan.code, interval: input.interval, outlets: billableOutlets, chargePaise, creditPaise: chargePaise < 0 ? -chargePaise : 0, totalWithGstPaise: chargePaise > 0 ? gst.totalPaise : 0, invoice: null };
    }
        await tx.query("update subscriptions set status = 'cancelled' where id = $1", [cur.subscriptionId]);
    await tx.query(
      `insert into subscriptions (tenant_id, plan_id, status, billing_interval, outlets, current_period_start, current_period_end, provider)
       values ($1,$2,'active',$3,$4,$5,$6,$7)`,
      [tenantId, plan.id, input.interval, billableOutlets, periodStart, periodEnd, cfg.razorpay.keyId ? "razorpay" : "manual"],
    );
    let invoice = null;
    if (chargePaise > 0) {
      const org = await tx.query<{ state_code: string | null; gstin: string | null }>("select state_code, gstin from organizations where id = $1", [tenantId]);
      const gstin = input.gstin ?? org.rows[0]?.gstin ?? null;
      if (input.gstin) await tx.query("update organizations set gstin = $2 where id = $1", [tenantId, input.gstin]);
      const customerState = gstin ? stateFromGstin(gstin) : (org.rows[0]?.state_code ?? cfg.supplierStateCode);
      invoice = await issueInvoice(db, tx, cfg, tenantId, {
        lines: [{ description: `${plan.name} plan, ${billableOutlets} outlet(s), ${input.interval === "year" ? "annual" : "monthly"}${intervalChanged || cur.monthlyPaise === 0 ? "" : " (prorated)"}`, amountPaise: chargePaise, sac: cfg.gstSac }],
        customerState,
        gstin,
      });
    }
    if (invoice && input.paymentId) {
      await tx.query("update invoices set status = 'paid', provider_payment_id = $2 where id = $1", [(invoice as { id: string }).id, input.paymentId]);
      (invoice as { status: string }).status = "paid";
    }
    await audit(tx, tenantId, { actorUserId: actor, action: "billing.change_plan", entity: "subscription", data: { from: cur.planCode, to: plan.code, interval: input.interval, outlets: billableOutlets, chargePaise } });
    return { plan: plan.code, interval: input.interval, outlets: billableOutlets, chargePaise, creditPaise: chargePaise < 0 ? -chargePaise : 0, invoice };
  });
}

export async function issueInvoice(
  db: Db,
  tx: Tx,
  cfg: ApiConfig,
  tenantId: string,
  input: { lines: { description: string; amountPaise: number; sac: string }[]; customerState: string; gstin: string | null },
) {
  const gst = computeGst({ lines: input.lines, supplierState: cfg.supplierStateCode, customerState: input.customerState, gstRateBps: 1800 });
  const now = new Date();
  const seq = await nextInvoiceSeq(db, financialYear(now));
  const number = invoiceNumber(cfg.invoicePrefix, now, seq);
  const r = await tx.query(
    `insert into invoices (tenant_id, number, issued_at, lines, subtotal_paise, cgst_paise, sgst_paise, igst_paise, total_paise, customer_gstin, customer_state, status)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'issued') returning *`,
    [tenantId, number, now, JSON.stringify(input.lines), gst.subtotalPaise, gst.cgstPaise, gst.sgstPaise, gst.igstPaise, gst.totalPaise, input.gstin, input.customerState],
  );
  return r.rows[0];
}

export async function cancelAtPeriodEnd(tx: Tx, tenantId: string, cancel: boolean, actor: string | null) {
  const cur = await currentPlan(tx);
  await tx.query("update subscriptions set cancel_at_period_end = $2 where id = $1", [cur.subscriptionId, cancel]);
  await audit(tx, tenantId, { actorUserId: actor, action: cancel ? "billing.cancel" : "billing.resume", entity: "subscription", entityId: cur.subscriptionId });
  return { cancelAtPeriodEnd: cancel, periodEnd: cur.periodEnd, note: "You keep full access until the period ends. After that you move to Free; no data is deleted." };
}


// ------------------------------------------------------------------ Razorpay checkout

/** Razorpay signs successful payments: HMAC-SHA256(order_id + "|" + payment_id, key_secret), hex. */
export function verifyRazorpaySignature(orderId: string, paymentId: string, signature: string, keySecret: string): boolean {
  const expected = createHmac("sha256", keySecret).update(`${orderId}|${paymentId}`).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Step 1 of a paid plan change: quote it (proration + GST) and create a Razorpay order.
 * Without Razorpay keys the server is in test mode and the caller applies the change directly.
 */
export async function createCheckout(db: Db, cfg: ApiConfig, tenantId: string, input: { planCode: string; interval: "month" | "year"; outlets: number; gstin?: string | null }, fetchImpl: typeof fetch = fetch) {
  const q = await changePlan(db, cfg, tenantId, { ...input, dryRun: true }, null);
  const quote = { ...q, totalWithGstPaise: "totalWithGstPaise" in q ? (q.totalWithGstPaise ?? 0) : 0 };
  if (!cfg.razorpay.keyId || !cfg.razorpay.keySecret) return { mode: "test" as const, quote };
  if (quote.totalWithGstPaise <= 0) return { mode: "free" as const, quote };
  const res = await fetchImpl("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Basic ${Buffer.from(`${cfg.razorpay.keyId}:${cfg.razorpay.keySecret}`).toString("base64")}` },
    body: JSON.stringify({ amount: quote.totalWithGstPaise, currency: "INR", receipt: `plan-${Date.now()}`, notes: { tenant: tenantId, plan: input.planCode, interval: input.interval } }),
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; error?: { description?: string } };
  if (!res.ok || !body.id) throw new AppError(502, "payment_provider_error", body.error?.description ?? "Couldn't start the payment. Try again.");
  await withTenant(db, tenantId, (tx) =>
    tx.query("insert into payment_orders (tenant_id, provider_order_id, plan_code, billing_interval, outlets, amount_paise) values ($1,$2,$3,$4,$5,$6)", [
      tenantId,
      body.id,
      input.planCode,
      input.interval,
      quote.outlets,
      quote.totalWithGstPaise,
    ]),
  );
  return { mode: "razorpay" as const, quote, orderId: body.id, keyId: cfg.razorpay.keyId, amountPaise: quote.totalWithGstPaise };
}

/** Step 2: verify Razorpay's signature, then apply the plan change and mark the invoice paid. Idempotent per order. */
export async function completeCheckout(db: Db, cfg: ApiConfig, tenantId: string, input: { orderId: string; paymentId: string; signature: string }, actor: string | null) {
  if (!cfg.razorpay.keySecret) throw new AppError(501, "not_configured", "Payments aren't configured");
  if (!verifyRazorpaySignature(input.orderId, input.paymentId, input.signature, cfg.razorpay.keySecret)) throw new AppError(400, "bad_signature", "Payment couldn't be verified");
  const o = await withTenant(db, tenantId, async (tx) => {
    const r = await tx.query<{ status: string; plan_code: string; billing_interval: "month" | "year"; outlets: number }>("select status, plan_code, billing_interval, outlets from payment_orders where provider_order_id = $1 for update", [input.orderId]);
    if (!r.rows[0]) throw notFound("Order not found");
    if (r.rows[0].status === "paid") return { ...r.rows[0], already: true };
    await tx.query("update payment_orders set status = 'paid', provider_payment_id = $2, paid_at = now() where provider_order_id = $1", [input.orderId, input.paymentId]);
    return { ...r.rows[0], already: false };
  });
  if (o.already) return { applied: false, already: true };
  const res = await changePlan(db, cfg, tenantId, { planCode: o.plan_code, interval: o.billing_interval, outlets: o.outlets, paymentId: input.paymentId }, actor);
  return { applied: true, already: false, ...res };
}
