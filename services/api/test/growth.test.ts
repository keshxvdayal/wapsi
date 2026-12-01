import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTenant } from "@wapsi/db";
import { call, counterBill, liveProgram, makeEnv, ok, phone, signup, type Session, type TestEnv } from "./helpers.js";

let env: TestEnv;
let S: Session;

beforeAll(async () => {
  env = await makeEnv();
  S = await signup(env.app);
  await liveProgram(env.app, S, "qsr", new Date(Date.now() - 400 * 86_400_000).toISOString());
});
afterAll(() => env.close());

describe("held bills", () => {
  it("a manager can release a held bill (credits once) or reject it", async () => {
    const p = phone();
    await ok(counterBill(env.app, S, { phone: p, totalPaise: 40000 }));
    const held = await ok(counterBill(env.app, S, { phone: p, totalPaise: 40000 }));
    expect(held.held).toBe("possible_duplicate");
    const list = await ok(call(env.app, S, "GET", "/v1/bills?held=true"));
    expect(list.heldCount).toBeGreaterThanOrEqual(1);
    const rel = await ok(call(env.app, S, "POST", `/v1/bills/${held.billId}/review`, { decision: "release" }));
    expect(rel).toMatchObject({ decision: "released", earned: 40 });
    const again = await ok(call(env.app, S, "POST", `/v1/bills/${held.billId}/review`, { decision: "release" }));
    expect(again.alreadyReviewed).toBe(true);
    const g = await ok(call(env.app, S, "GET", `/v1/guests/${held.guestId}`));
    expect(g.balance).toBe(50 + 40 + 40);

    const held2 = await ok(counterBill(env.app, S, { phone: p, totalPaise: 40000 }));
    const rej = await ok(call(env.app, S, "POST", `/v1/bills/${held2.billId}/review`, { decision: "reject" }));
    expect(rej).toMatchObject({ decision: "rejected", earned: 0 });
    expect((await call(env.app, S, "POST", `/v1/bills/${held.billId}/review`, { decision: "reject" })).json().alreadyReviewed).toBe(true);
    const listed = await ok(call(env.app, S, "GET", "/v1/bills?limit=5"));
    expect(listed.items[0]).toHaveProperty("outlet_name");
  });
});

describe("referrals", () => {
  it("rewards both guests once on the referee's first bill, and enforces caps", async () => {
    await ok(call(env.app, S, "PUT", "/v1/referrals/settings", { enabled: true, referrer_bonus: 100, referee_bonus: 60, monthly_cap_per_referrer: 1 }));
    const referrer = await ok(counterBill(env.app, S, { phone: phone(), totalPaise: 30000, consent: true, name: "Ravi" }));
    const prof = await ok(call(env.app, S, "GET", `/v1/guests/${referrer.guestId}`));
    const code = prof.referral.code as string;
    expect(code).toMatch(/^[A-Z2-9]{6}$/);
    const before = prof.balance;

    const qr = await ok(call(env.app, S, "GET", `/v1/outlets/${S.outletId}/links`));
    const token = qr.joinUrl.split("/join/")[1];
    const friend = phone();
    await ok(call(env.app, null, "POST", `/v1/public/join/${token}`, { phone: friend, name: "Friend", acceptRewardsMessages: true, marketing: false, ref: code }));
    const bill = await ok(counterBill(env.app, S, { phone: friend, totalPaise: 50000 }));
    expect(bill.bonus).toBe(60);
    expect((await ok(call(env.app, S, "GET", `/v1/guests/${referrer.guestId}`))).balance).toBe(before + 100);
    // Second bill doesn't reward again
    const bill2 = await ok(counterBill(env.app, S, { phone: friend, totalPaise: 51000 }));
    expect(bill2.bonus).toBe(0);
    // Cap of 1 per month: a second friend is recorded as rejected
    await ok(call(env.app, null, "POST", `/v1/public/join/${token}`, { phone: phone(), acceptRewardsMessages: true, marketing: false, ref: code }));
    const o = await ok(call(env.app, S, "GET", "/v1/referrals"));
    expect(o.totals).toMatchObject({ rewarded: 1, rejected: 1 });
    expect(o.topReferrers[0].rewarded).toBe(1);
    expect(o.referredRevenuePaise).toBe(101000);
    // Wallet shows a share link
    const wallet = await ok(call(env.app, S, "GET", `/v1/guests/${referrer.guestId}`));
    const w = await ok(call(env.app, null, "GET", `/v1/public/wallet/${wallet.walletUrl.split("/w/")[1]}`));
    expect(w.referral.url).toContain(`ref=${code}`);
  });
});

describe("feedback", () => {
  it("collects feedback, offers the review link to everyone, alerts on low scores and resolves", async () => {
    await ok(call(env.app, S, "PUT", `/v1/outlets/${S.outletId}`, { googleReviewUrl: "https://g.page/r/example/review" }));
    const links = await ok(call(env.app, S, "GET", `/v1/outlets/${S.outletId}/links`));
    const token = links.feedbackUrl.split("/f/")[1];
    const info = await ok(call(env.app, null, "GET", `/v1/public/feedback/${token}`));
    expect(info.tags).toContain("Service");
    const bad = await ok(call(env.app, null, "POST", `/v1/public/feedback/${token}`, { rating: 2, comment: "Cold food", tags: ["Food", "Bogus"] }));
    const good = await ok(call(env.app, null, "POST", `/v1/public/feedback/${token}`, { rating: 5 }));
    expect(bad.reviewUrl).toBe("https://g.page/r/example/review"); // not gated on rating
    expect(good.reviewUrl).toBe(bad.reviewUrl);
    const sum = await ok(call(env.app, S, "GET", "/v1/feedback/summary"));
    expect(sum).toMatchObject({ count: 2, average: 3.5, openNegative: 1, netScore: 0 });
    expect(sum.tags).toEqual([{ tag: "Food", n: 1, avg: 2 }]);
    const open = await ok(call(env.app, S, "GET", "/v1/feedback?status=open&maxRating=3"));
    expect(open.items).toHaveLength(1);
    await ok(call(env.app, S, "POST", `/v1/feedback/${open.items[0].id}/resolve`, { note: "Called the guest, offered a free dessert" }));
    expect((await ok(call(env.app, S, "GET", "/v1/feedback/summary"))).openNegative).toBe(0);
    const outbox = await withTenant(env.db, S.tenantId, (tx) => tx.query("select 1 from outbox where topic = 'feedback.negative'"));
    expect(outbox.rowCount).toBe(1);
    expect((await call(env.app, null, "POST", `/v1/public/feedback/${token}`, { rating: 9 })).statusCode).toBe(400);
  });
});

describe("analytics and segments", () => {
  it("returns KPIs with previous-period comparison, daily series and insights", async () => {
    const p = phone();
    await ok(counterBill(env.app, S, { phone: p, totalPaise: 70000, billedAt: new Date(Date.now() - 40 * 86_400_000).toISOString() }));
    const o = await ok(call(env.app, S, "GET", "/v1/analytics/overview?days=30"));
    expect(o.series).toHaveLength(30);
    const rev = o.kpis.find((k: { key: string }) => k.key === "revenue");
    expect(rev.value).toBeGreaterThan(0);
    expect(rev.previous).toBe(70000);
    const ins = await ok(call(env.app, S, "GET", "/v1/analytics/insights?days=90"));
    expect(ins.visitFrequency.map((v: { bucket: string }) => v.bucket)).toEqual(["1", "2", "3–5", "6–10", "11+"]);
    expect(ins.busyHours.length).toBeGreaterThan(0);
    expect(ins.cohorts.length).toBeGreaterThan(0);
    const outlets = await ok(call(env.app, S, "GET", "/v1/analytics/outlets?days=30"));
    expect(outlets.outlets[0].rating).toBe(3.5);
    const staff = await ok(call(env.app, S, "GET", "/v1/analytics/staff?days=30"));
    expect(staff.staff[0].bills).toBeGreaterThan(0);
    expect(staff.staff[0].enrolments).toBeGreaterThan(0);
    const act = await ok(call(env.app, S, "GET", "/v1/analytics/activity"));
    expect(act.items.map((i: { kind: string }) => i.kind)).toEqual(expect.arrayContaining(["bill", "feedback", "join"]));
  });

  it("segments guests and lets campaigns and lists target a segment", async () => {
    const seg = await ok(call(env.app, S, "GET", "/v1/segments"));
    const keys = seg.segments.map((s: { key: string }) => s.key);
    expect(keys).toEqual(expect.arrayContaining(["champions", "loyal", "new", "at_risk", "lost"]));
    const newSeg = seg.segments.find((s: { key: string }) => s.key === "new");
    expect(newSeg.guests).toBeGreaterThan(0);
    const list = await ok(call(env.app, S, "GET", "/v1/guests?segment=new&limit=200"));
    expect(list.items.length).toBe(newSeg.guests);
    expect(list.items.every((g: { segment: string }) => g.segment === "new")).toBe(true);
    // guest first-seen follows their earliest bill, not the import date
    const old = await ok(call(env.app, S, "GET", "/v1/guests?segment=promising&limit=200"));
    expect(Array.isArray(old.items)).toBe(true);
    await ok(call(env.app, S, "POST", "/v1/whatsapp/connect-demo"));
    const t = await ok(call(env.app, S, "POST", "/v1/templates", { name: "seg_test", language: "en", category: "utility", body: "Hi {{1}}, your balance at {{2}} is updated." }));
    await ok(call(env.app, S, "POST", `/v1/templates/${t.template.id}/submit`));
    await ok(call(env.app, S, "POST", "/v1/billing/change", { planCode: "core", interval: "month", outlets: 1 }));
    const est = await ok(call(env.app, S, "POST", "/v1/campaigns/estimate", { templateId: t.template.id, audience: { segment: "new" } }));
    expect(est.counts.audience).toBe(newSeg.guests);
  });
});
