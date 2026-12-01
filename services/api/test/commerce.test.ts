import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { completeCheckout, createCheckout, verifyRazorpaySignature } from "../src/modules/billing.js";
import { call, counterBill, liveProgram, makeEnv, ok, phone, signup, uniq, type Session, type TestEnv } from "./helpers.js";

let env: TestEnv;
let S: Session;

beforeAll(async () => {
  env = await makeEnv();
  S = await signup(env.app);
  await liveProgram(env.app, S, "qsr", new Date(Date.now() - 86_400_000).toISOString());
});
afterAll(() => env.close());

describe("rewards catalogue", () => {
  it("redeems a named reward for its point cost with OTP, regardless of bill size", async () => {
    const item = await ok(call(env.app, S, "POST", "/v1/reward-items", { name: "Free filter coffee", emoji: "☕", costUnits: 120, valuePaise: 7000 }));
    const b = await ok(counterBill(env.app, S, { phone: phone(), totalPaise: 100000 })); // 100 + 50 bonus
    const red = await ok(call(env.app, S, "POST", "/v1/redemptions", { guestId: b.guestId, outletId: S.outletId, billTotalPaise: 0, units: 0, rewardItemId: item.id }));
    expect(red).toMatchObject({ units: 120, rewardName: "Free filter coffee", valuePaise: 7000 });
    const done = await ok(call(env.app, S, "POST", `/v1/redemptions/${red.redemptionId}/confirm`, { otp: red.devOtp }));
    expect(done.balance).toBe(30);
    const again = await call(env.app, S, "POST", "/v1/redemptions", { guestId: b.guestId, outletId: S.outletId, billTotalPaise: 0, units: 0, rewardItemId: item.id });
    expect(again.statusCode).toBe(422);
    const list = await ok(call(env.app, S, "GET", "/v1/reward-items"));
    expect(list.items[0].redeemed).toBe(1);
  });
});

describe("offers", () => {
  it("validates, previews and records uses idempotently with per-guest limits", async () => {
    const o = await ok(call(env.app, S, "POST", "/v1/offers", { code: "welcome20", title: "20% off your next visit", kind: "percent", percentBps: 2000, maxDiscountPaise: 15000, minBillPaise: 30000 }));
    expect(o.code).toBe("WELCOME20");
    expect((await call(env.app, S, "POST", "/v1/offers", { code: "WELCOME20", title: "dup", kind: "flat", flatPaise: 100 })).statusCode).toBe(409);
    const g = await ok(counterBill(env.app, S, { phone: phone(), totalPaise: 20000 }));
    const base = { code: "Welcome20", outletId: S.outletId, guestId: g.guestId };
    const small = await call(env.app, S, "POST", "/v1/offers/apply", { ...base, billTotalPaise: 20000, idempotencyKey: uniq("ofr-") });
    expect(small.json().error.code).toBe("offer_min_bill");
    const prev = await ok(call(env.app, S, "POST", "/v1/offers/apply", { ...base, billTotalPaise: 100000, idempotencyKey: uniq("ofr-"), preview: true }));
    expect(prev.discountPaise).toBe(15000); // 20% of ₹1,000 capped at ₹150
    const key = uniq("ofr-");
    const used = await ok(call(env.app, S, "POST", "/v1/offers/apply", { ...base, billTotalPaise: 50000, idempotencyKey: key }));
    expect(used.discountPaise).toBe(10000);
    const replay = await ok(call(env.app, S, "POST", "/v1/offers/apply", { ...base, billTotalPaise: 50000, idempotencyKey: key }));
    expect(replay.replayed).toBe(true);
    const second = await call(env.app, S, "POST", "/v1/offers/apply", { ...base, billTotalPaise: 50000, idempotencyKey: uniq("ofr-") });
    expect(second.json().error.code).toBe("offer_guest_limit");
    const anon = await call(env.app, S, "POST", "/v1/offers/apply", { code: "WELCOME20", outletId: S.outletId, billTotalPaise: 50000, idempotencyKey: uniq("ofr-") });
    expect(anon.json().error.code).toBe("offer_needs_guest");
    const list = await ok(call(env.app, S, "GET", "/v1/offers"));
    expect(list.offers[0]).toMatchObject({ uses: 1, discount_total: 10000 });
    await ok(call(env.app, S, "POST", `/v1/offers/${o.id}/active`, { active: false }));
    expect((await call(env.app, S, "POST", "/v1/offers/apply", { ...base, billTotalPaise: 50000, idempotencyKey: uniq("ofr-") })).json().error.code).toBe("offer_invalid");
  });

  it("free-item and expired offers", async () => {
    await ok(call(env.app, S, "POST", "/v1/offers", { code: "FREEBROWNIE", title: "Free brownie", kind: "free_item", freeItem: "Brownie", totalLimit: 50, perGuestLimit: 1 }));
    const r = await ok(call(env.app, S, "POST", "/v1/offers/apply", { code: "FREEBROWNIE", outletId: S.outletId, billTotalPaise: 30000, idempotencyKey: uniq("ofr-") }));
    expect(r).toMatchObject({ kind: "free_item", freeItem: "Brownie", discountPaise: 0 });
    const past = new Date(Date.now() - 60_000).toISOString();
    const bad = await call(env.app, S, "POST", "/v1/offers", { code: "OLD10", title: "x", kind: "flat", flatPaise: 1000, endsAt: past });
    expect(bad.statusCode).toBeGreaterThanOrEqual(400); // ends before it starts
  });
});

describe("memberships", () => {
  it("sells, renews from the current end date, and members earn faster", async () => {
    const plan = await ok(call(env.app, S, "POST", "/v1/membership-plans", { name: "Chai Club", pricePaise: 49900, durationDays: 30, discountBps: 1000, pointsMultiplierBps: 20000, perks: "10% off + double points" }));
    const g = await ok(counterBill(env.app, S, { phone: phone(), totalPaise: 20000 }));
    const key = uniq("mem-");
    const sold = await ok(call(env.app, S, "POST", "/v1/memberships/sell", { planId: plan.id, guestId: g.guestId, outletId: S.outletId, paymentMethod: "upi", idempotencyKey: key }));
    expect(sold.replayed).toBe(false);
    expect((await ok(call(env.app, S, "POST", "/v1/memberships/sell", { planId: plan.id, guestId: g.guestId, outletId: S.outletId, paymentMethod: "upi", idempotencyKey: key }))).replayed).toBe(true);
    const renew = await ok(call(env.app, S, "POST", "/v1/memberships/sell", { planId: plan.id, guestId: g.guestId, outletId: S.outletId, paymentMethod: "cash", idempotencyKey: uniq("mem-") }));
    expect(renew.renewed).toBe(true);
    expect(new Date(renew.membership.starts_at).getTime()).toBe(new Date(sold.membership.ends_at).getTime());
    const member = await ok(call(env.app, S, "GET", `/v1/memberships`));
    expect(member.active).toBeGreaterThanOrEqual(1);
    expect(member.plans[0]).toMatchObject({ active_members: 1, revenue: 99800 });
  });

  it("applies the plan's points multiplier on bills", async () => {
    const plan = await ok(call(env.app, S, "POST", "/v1/membership-plans", { name: "Double", pricePaise: 10000, durationDays: 30, discountBps: 0, pointsMultiplierBps: 20000, perks: "2x" }));
    const ph = phone();
    const first = await ok(counterBill(env.app, S, { phone: ph, totalPaise: 50000 }));
    expect(first.earned).toBe(50);
    await ok(call(env.app, S, "POST", "/v1/memberships/sell", { planId: plan.id, guestId: first.guestId, outletId: S.outletId, paymentMethod: "cash", idempotencyKey: uniq("mem-") }));
    const second = await ok(counterBill(env.app, S, { phone: ph, totalPaise: 60000 }));
    expect(second.earned).toBe(120);
    const look = await ok(call(env.app, S, "GET", `/v1/guests/lookup?phone=${ph}&outletId=${S.outletId}`));
    expect(look.membership).toMatchObject({ name: "Double", multiplierBps: 20000 });
  });
});

describe("assistant", () => {
  it("suggests actions with cost and approval only creates a draft", async () => {
    await ok(call(env.app, S, "POST", "/v1/whatsapp/connect-demo"));
    const t = await ok(call(env.app, S, "POST", "/v1/templates", { name: "winback_asst", language: "en", category: "marketing", body: "Hi {{1}}, we miss you at {{2}}. Reply STOP to opt out." }));
    await ok(call(env.app, S, "POST", `/v1/templates/${t.template.id}/submit`));
    await ok(call(env.app, S, "POST", "/v1/billing/change", { planCode: "core", interval: "month", outlets: 1 }));
    // Lapsed guests who agreed to offers
    for (let i = 0; i < 8; i++)
      await ok(counterBill(env.app, S, { phone: phone(), totalPaise: 40000 + i, consent: true, billedAt: new Date(Date.now() - 75 * 86_400_000).toISOString() }));
    const r = await ok(call(env.app, S, "GET", "/v1/assistant"));
    const s = r.suggestions.find((x: { kind: string }) => x.kind === "campaign");
    expect(s).toBeTruthy();
    expect(s.costPaise).toBeGreaterThan(0);
    expect(s.expectedRevenuePaise).toBeGreaterThan(0);
    expect(s.basis).toMatch(/assumption|measured/);
    const sentBefore = env.fake.sent.length;
    const a = await ok(call(env.app, S, "POST", "/v1/assistant/approve", { id: s.id }));
    expect(a.result).toBe("campaign_draft");
    expect(env.fake.sent.length).toBe(sentBefore);
    const c = await ok(call(env.app, S, "GET", "/v1/campaigns"));
    expect(c.campaigns.find((x: { id: string }) => x.id === a.campaignId).status).toBe("draft");
    expect((await call(env.app, S, "POST", "/v1/assistant/approve", { id: "nope" })).statusCode).toBe(404);
  });
});

describe("Razorpay checkout", () => {
  it("verifies signatures", () => {
    const sig = createHmac("sha256", "secret").update("order_1|pay_1").digest("hex");
    expect(verifyRazorpaySignature("order_1", "pay_1", sig, "secret")).toBe(true);
    expect(verifyRazorpaySignature("order_1", "pay_2", sig, "secret")).toBe(false);
    expect(verifyRazorpaySignature("order_1", "pay_1", "short", "secret")).toBe(false);
  });

  it("test mode without keys; with keys creates an order, verifies payment and marks the invoice paid once", async () => {
    const T = await signup(env.app);
    const test = await ok(call(env.app, T, "POST", "/v1/billing/checkout", { planCode: "core", interval: "month", outlets: 1 }));
    expect(test.mode).toBe("test");
    expect(test.quote.totalWithGstPaise).toBe(200482);

    const cfg = { ...env.deps.cfg, razorpay: { keyId: "rzp_test_x", keySecret: "shh", webhookSecret: null } };
    let sent: { url: string; body: { amount: number } } | null = null;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      sent = { url, body: JSON.parse(String(init.body)) };
      return new Response(JSON.stringify({ id: "order_ABC" }), { status: 200 });
    }) as unknown as typeof fetch;
    const co = await createCheckout(env.db, cfg, T.tenantId, { planCode: "core", interval: "month", outlets: 1 }, fakeFetch);
    expect(co).toMatchObject({ mode: "razorpay", orderId: "order_ABC", amountPaise: 200482 });
    expect(sent!.url).toBe("https://api.razorpay.com/v1/orders");
    expect(sent!.body.amount).toBe(200482);

    await expect(completeCheckout(env.db, cfg, T.tenantId, { orderId: "order_ABC", paymentId: "pay_1", signature: "bad" }, null)).rejects.toThrow(/verified/);
    const sig = createHmac("sha256", "shh").update("order_ABC|pay_1").digest("hex");
    const done = await completeCheckout(env.db, cfg, T.tenantId, { orderId: "order_ABC", paymentId: "pay_1", signature: sig }, null);
    expect(done.applied).toBe(true);
    const again = await completeCheckout(env.db, cfg, T.tenantId, { orderId: "order_ABC", paymentId: "pay_1", signature: sig }, null);
    expect(again.already).toBe(true);
    const billing = await ok(call(env.app, T, "GET", "/v1/billing"));
    expect(billing.subscription.planCode).toBe("core");
    expect(billing.invoices[0].status).toBe("paid");
  });
});
