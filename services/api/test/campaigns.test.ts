import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTenant } from "@wapsi/db";
import { dispatchCampaign } from "../src/modules/campaigns.js";
import { runJourneys } from "../src/modules/journeys.js";
import { handleWhatsappEvents } from "../src/routes/messaging.js";
import { call, counterBill, liveProgram, makeEnv, ok, phone, signup, uniq, type Session, type TestEnv } from "./helpers.js";

let env: TestEnv;
let S: Session;
let templateId: string;
const consented: { phone: string; guestId: string }[] = [];
const MIDDAY_IST = () => new Date("2026-12-01T06:30:00Z"); // 12:00 IST
const NIGHT_IST = () => new Date("2026-12-01T17:00:00Z"); // 22:30 IST
const deps = () => ({ db: env.db, providerFor: env.deps.providerFor, maxPerSecond: 1000, now: MIDDAY_IST, sleep: async () => {} });

beforeAll(async () => {
  env = await makeEnv();
  S = await signup(env.app);
  await liveProgram(env.app, S, "qsr");
  // 40 consented guests last seen 45 days ago, 10 without consent
  for (let i = 0; i < 50; i++) {
    const p = phone();
    const r = await ok(counterBill(env.app, S, { phone: p, totalPaise: 50000 + i * 100, consent: i < 40, billedAt: new Date(Date.now() - 45 * 86_400_000).toISOString(), name: `Guest ${i}` }));
    if (i < 40) consented.push({ phone: p, guestId: r.guestId });
  }
  await ok(call(env.app, S, "POST", "/v1/whatsapp/connect-demo"));
  const t = await ok(call(env.app, S, "POST", "/v1/templates", { name: "winback_45", language: "en", category: "marketing", body: "Hi {{1}}, we miss you at {{2}}! Your points are waiting. Reply STOP to opt out." }));
  templateId = t.template.id;
  await ok(call(env.app, S, "POST", `/v1/templates/${templateId}/submit`));
});
afterAll(() => env.close());

describe("plan gating", () => {
  it("campaigns need a paid plan; data stays on Free", async () => {
    const r = await call(env.app, S, "POST", "/v1/campaigns/estimate", { templateId, audience: { lastVisitDaysMin: 30 } });
    expect(r.statusCode).toBe(402);
    await ok(call(env.app, S, "POST", "/v1/billing/change", { planCode: "core", interval: "month", outlets: 1 }));
  });
});

describe("templates", () => {
  it("warns when a 'utility' template reads like a promotion and requires opt-out text for marketing", async () => {
    const chk = await ok(call(env.app, S, "POST", "/v1/templates/check", { body: "Flat 20% off this weekend!", category: "utility" }));
    expect(chk.suggested).toBe("marketing");
    const r = await call(env.app, S, "POST", "/v1/templates", { name: uniq("promo_"), language: "en", category: "marketing", body: "Big sale today" });
    expect(r.json().error.code).toBe("missing_opt_out");
  });
});

describe("campaign cost control and holdout", () => {
  let campaignId: string;

  it("estimates cost before sending, with holdout and suppression broken out", async () => {
    // Budget for exactly 20 marketing messages incl. GST (₹1.018458 each)
    await ok(call(env.app, S, "PUT", "/v1/settings/messaging", { monthlyCapMicro: 20 * 1_018_458 }));
    const est = await ok(call(env.app, S, "POST", "/v1/campaigns/estimate", { templateId, audience: { lastVisitDaysMin: 30 } }));
    expect(est.counts.audience).toBe(50);
    expect(est.counts.noConsent).toBe(10);
    expect(est.counts.sendable + est.counts.control).toBe(40);
    expect(est.holdoutBps).toBe(1000);
    expect(est.cost.rateMicro).toBe(863100);
    expect(est.cost.totalMicro).toBe(est.counts.sendable * 1_018_458);
    expect(est.budget.affordableMessages).toBe(20);
    expect(est.budget.willStopEarly).toBe(true);
    expect(est.rateSource).toMatch(/UNVERIFIED/);
  });

  it("nothing sends until approved; dispatch hard-stops at the budget cap", async () => {
    const c = await ok(call(env.app, S, "POST", "/v1/campaigns", { name: "Win back 45d", templateId, audience: { lastVisitDaysMin: 30 } }));
    campaignId = c.id;
    expect(env.fake.sent).toHaveLength(0);
    const appr = await ok(call(env.app, S, "POST", `/v1/campaigns/${campaignId}/approve`));
    expect(appr.recipients).toBe(50);
    expect(env.enqueued).toContainEqual({ tenantId: S.tenantId, campaignId });
    expect((await call(env.app, S, "POST", `/v1/campaigns/${campaignId}/approve`)).statusCode).toBe(409);

    const res = await dispatchCampaign(deps(), S.tenantId, campaignId, 7);
    expect(res.sent).toBe(20);
    expect(res.status).toBe("stopped_budget");
    expect(res.skippedBudget).toBe(appr.queued - 20);
    expect(env.fake.sent).toHaveLength(20);
    expect(env.fake.sent[0]!.variables[1]).toMatch(/Cafe/);

    const s = await ok(call(env.app, S, "GET", "/v1/settings/messaging"));
    expect(s.month_spent_micro).toBe(20 * 1_018_458);
    expect(s.month_spent_micro).toBeLessThanOrEqual(s.monthly_cap_micro);
    const wallet = await withTenant(env.db, S.tenantId, (tx) => tx.query<{ s: number }>("select coalesce(sum(amount_micro),0)::bigint as s from message_wallet_entries"));
    expect(wallet.rows[0]!.s).toBe(s.month_spent_micro);
    // Running dispatch again does nothing
    const again = await dispatchCampaign(deps(), S.tenantId, campaignId);
    expect(again.sent).toBe(0);
  });

  it("reconciles delivery and refunds messages Meta marks non-billable", async () => {
    const sent = await withTenant(env.db, S.tenantId, (tx) => tx.query<{ provider_message_id: string }>("select provider_message_id from campaign_recipients where campaign_id = $1 and status = 'sent' limit 2", [campaignId]));
    const [m1, m2] = sent.rows.map((r) => r.provider_message_id);
    const ts = String(Math.floor(Date.now() / 1000));
    await handleWhatsappEvents(env.deps, {
      entry: [{ changes: [{ value: { statuses: [
        { id: m1, status: "delivered", timestamp: ts, pricing: { billable: true, category: "marketing" } },
        { id: m1, status: "read", timestamp: ts },
        { id: m2, status: "delivered", timestamp: ts, pricing: { billable: false, category: "marketing" } },
        { id: m2, status: "delivered", timestamp: ts, pricing: { billable: false, category: "marketing" } },
      ] } }] }],
    });
    const rep = await ok(call(env.app, S, "GET", `/v1/campaigns/${campaignId}/report`));
    expect(rep.delivery.read).toBe(1);
    expect(rep.delivery.delivered).toBe(1);
    const s = await ok(call(env.app, S, "GET", "/v1/settings/messaging"));
    expect(s.month_spent_micro).toBe(19 * 1_018_458); // one refund, applied once
  });

  it("reports attributed and incremental revenue separately", async () => {
    const treated = await withTenant(env.db, S.tenantId, (tx) =>
      tx.query<{ guest_id: string }>("select guest_id from campaign_recipients where campaign_id = $1 and grp = 'treated' and status <> 'suppressed' limit 6", [campaignId]),
    );
    const phones = new Map(consented.map((c) => [c.guestId, c.phone]));
    for (const r of treated.rows) await ok(counterBill(env.app, S, { phone: phones.get(r.guest_id)!, totalPaise: 60000 + Math.floor(Math.random() * 1000) }));
    const control = await withTenant(env.db, S.tenantId, (tx) =>
      tx.query<{ guest_id: string }>("select guest_id from campaign_recipients where campaign_id = $1 and grp = 'control' and status <> 'suppressed' limit 1", [campaignId]),
    );
    expect(control.rowCount).toBe(1);
    await ok(counterBill(env.app, S, { phone: phones.get(control.rows[0]!.guest_id)!, totalPaise: 61000 }));
    const rep = await ok(call(env.app, S, "GET", `/v1/campaigns/${campaignId}/report`));
    expect(rep.lift.attributedRevenuePaise).toBeGreaterThan(0);
    // Some unmessaged guests came back too, so the message's real effect is smaller than what messaged guests spent.
    expect(rep.lift.incrementalRevenuePaise).toBeLessThan(rep.lift.attributedRevenuePaise);
    expect(["too_early", "possible", "likely_real", "no_control"]).toContain(rep.lift.confidence);
    expect(rep.lift.explanation).toMatch(/came back/);
  });

  it("defers during quiet hours instead of sending", async () => {
    await ok(call(env.app, S, "PUT", "/v1/settings/messaging", { monthlyCapMicro: 1_000_000_000 }));
    const c = await ok(call(env.app, S, "POST", "/v1/campaigns", { name: "Night test", templateId, audience: { lastVisitDaysMin: 30 }, holdoutBps: 0 }));
    await ok(call(env.app, S, "POST", `/v1/campaigns/${c.id}/approve`));
    const before = env.fake.sent.length;
    const r = await dispatchCampaign({ ...deps(), now: NIGHT_IST }, S.tenantId, c.id);
    expect(r.deferredUntil?.toISOString()).toBe("2026-12-02T03:30:00.000Z");
    expect(env.fake.sent.length).toBe(before);
    await ok(call(env.app, S, "POST", `/v1/campaigns/${c.id}/cancel`));
  });
});

describe("opt-out", () => {
  it("STOP revokes consent immediately and the guest drops out of the next audience", async () => {
    const acc = await withTenant(env.db, S.tenantId, (tx) => tx.query<{ id: string }>("select id from whatsapp_accounts where status = 'connected'"));
    await env.db.query("update whatsapp_accounts set phone_number_id = $2 where id = $1", [acc.rows[0]!.id, `PN-${S.tenantId}`]);
    const target = consented[0]!;
    await handleWhatsappEvents(env.deps, {
      entry: [{ changes: [{ value: { metadata: { phone_number_id: `PN-${S.tenantId}` }, messages: [{ from: `91${target.phone}`, type: "text", timestamp: "1764576000", text: { body: "STOP" } }] } }] }],
    });
    const prof = await ok(call(env.app, S, "GET", `/v1/guests/${target.guestId}`));
    expect(prof.consents).toEqual({ whatsappMarketing: false, whatsappTransactional: false });
    // Audience = everyone: earlier tests give some guests a fresh visit, which would drop them from a "lapsed" audience.
    const est = await ok(call(env.app, S, "POST", "/v1/campaigns/estimate", { templateId, audience: {} }));
    expect(est.counts.optedOut).toBe(1);
  });
});

describe("journeys", () => {
  it("welcome journey sends once per new consented guest, with holdout and budget", async () => {
    const t = await ok(call(env.app, S, "POST", "/v1/templates", { name: "welcome_en", language: "en", category: "utility", body: "Hi {{1}}, welcome to {{2}} rewards." }));
    await ok(call(env.app, S, "POST", `/v1/templates/${t.template.id}/submit`));
    await ok(call(env.app, S, "PUT", "/v1/journeys/welcome", { templateId: t.template.id, enabled: true }));
    const r1 = await runJourneys(deps(), S.tenantId);
    expect(r1.sent + r1.held + r1.suppressed).toBe(50);
    expect(r1.sent).toBeGreaterThan(25); // ~39 eligible minus a random ~10% holdout
    expect(r1.suppressed).toBeGreaterThanOrEqual(10);
    const r2 = await runJourneys(deps(), S.tenantId);
    expect(r2.sent).toBe(0);
  });
});
