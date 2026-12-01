import { strFromU8, unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call, counterBill, liveProgram, makeEnv, ok, phone, signup, type Session, type TestEnv } from "./helpers.js";

let env: TestEnv;
let S: Session;

beforeAll(async () => {
  env = await makeEnv();
  S = await signup(env.app);
  await liveProgram(env.app, S, "cafe");
});
afterAll(() => env.close());

describe("data export on the free plan", () => {
  it("owner downloads everything in one click, including phone numbers", async () => {
    const p = phone();
    await ok(counterBill(env.app, S, { phone: p, totalPaise: 20000, consent: true, name: "Free Plan Guest" }));
    const billing = await ok(call(env.app, S, "GET", "/v1/billing"));
    expect(billing.subscription.planCode).toBe("free");
    const r = await call(env.app, S, "GET", "/v1/export");
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toBe("application/zip");
    const files = unzipSync(new Uint8Array(r.rawPayload));
    expect(Object.keys(files)).toEqual(expect.arrayContaining(["guests.csv", "bills.csv", "ledger_transactions.csv", "ledger_entries.csv", "consents.csv", "README.txt"]));
    const guests = strFromU8(files["guests.csv"]!);
    expect(guests).toContain(`+91${p}`);
    expect(guests).toContain("Free Plan Guest");
    expect(strFromU8(files["ledger_entries.csv"]!).split("\n").length).toBeGreaterThan(2);
  });

  it("neutralises spreadsheet formula injection in exported cells", async () => {
    await ok(counterBill(env.app, S, { phone: phone(), totalPaise: 20000, name: "=HYPERLINK(\"x\")" }));
    const files = unzipSync(new Uint8Array((await call(env.app, S, "GET", "/v1/export")).rawPayload));
    expect(strFromU8(files["guests.csv"]!)).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe("guest rights", () => {
  it("per-guest export and erasure", async () => {
    const p = phone();
    const b = await ok(counterBill(env.app, S, { phone: p, totalPaise: 20000, consent: true, name: "Erase Me" }));
    const ex = await ok(call(env.app, S, "GET", `/v1/guests/${b.guestId}/export`));
    expect(ex.guest.phone).toBe(`+91${p}`);
    expect(ex.bills).toHaveLength(1);
    await ok(call(env.app, S, "DELETE", `/v1/guests/${b.guestId}`));
    const prof = await ok(call(env.app, S, "GET", `/v1/guests/${b.guestId}`));
    expect(prof.guest).toMatchObject({ erased: true, phone: null, name: null });
    expect(prof.consents.whatsappMarketing).toBe(false);
    const look = await ok(call(env.app, S, "GET", `/v1/guests/lookup?phone=${p}&outletId=${S.outletId}`));
    expect(look.found).toBe(false);
    const files = unzipSync(new Uint8Array((await call(env.app, S, "GET", "/v1/export")).rawPayload));
    expect(strFromU8(files["guests.csv"]!)).not.toContain(p);
  });
});

describe("plans and billing", () => {
  it("publishes plans publicly", async () => {
    const r = await ok(call(env.app, null, "GET", "/v1/public/plans"));
    expect(r.plans.map((p: { code: string }) => p.code)).toEqual(["free", "core", "growth"]);
    const rc = await ok(call(env.app, null, "GET", "/v1/public/rate-cards"));
    expect(rc.rateCards.find((c: { category: string }) => c.category === "marketing").rateMicro).toBe(863100);
  });

  it("upgrades with a GST invoice (CGST+SGST intra-state), then prorates", async () => {
    const up = await ok(call(env.app, S, "POST", "/v1/billing/change", { planCode: "core", interval: "month", outlets: 1 }));
    expect(up.chargePaise).toBe(169900);
    expect(up.invoice).toMatchObject({ subtotal_paise: 169900, cgst_paise: 15291, sgst_paise: 15291, igst_paise: 0, total_paise: 200482 });
    expect(up.invoice.number).toMatch(/^WP\/\d{4}-\d{2}\/\d{5}$/);
    const up2 = await ok(call(env.app, S, "POST", "/v1/billing/change", { planCode: "growth", interval: "month", outlets: 1 }));
    expect(up2.chargePaise).toBeGreaterThan(140000); // nearly a full month's difference (₹1,500), prorated
    expect(up2.chargePaise).toBeLessThanOrEqual(150000);
    const inv = await ok(call(env.app, S, "GET", `/v1/billing/invoices/${encodeURIComponent(up.invoice.number)}`));
    expect(inv.supplier.sac).toBeTruthy();
  });

  it("uses IGST for an out-of-state GSTIN and validates GSTINs", async () => {
    const bad = await call(env.app, S, "POST", "/v1/billing/change", { planCode: "core", interval: "year", outlets: 1, gstin: "27AAPFU0939F1ZX" });
    expect(bad.statusCode).toBe(400);
    const r = await ok(call(env.app, S, "POST", "/v1/billing/change", { planCode: "core", interval: "year", outlets: 1, gstin: "27AAPFU0939F1ZV" }));
    expect(r.invoice.igst_paise).toBeGreaterThan(0);
    expect(r.invoice.cgst_paise).toBe(0);
  });

  it("downgrade never deletes data and refuses when outlets exceed the plan", async () => {
    await ok(call(env.app, S, "POST", "/v1/outlets", { brandId: S.brandId, name: "Second outlet" }));
    const r = await call(env.app, S, "POST", "/v1/billing/change", { planCode: "free", interval: "month", outlets: 1 });
    expect(r.statusCode).toBe(409);
    expect(r.json().error.message).toMatch(/Nothing will be deleted/);
    const c = await ok(call(env.app, S, "POST", "/v1/billing/cancel", { cancel: true }));
    expect(c.note).toMatch(/no data is deleted/);
  });
});

describe("guest-facing pages", () => {
  it("QR join records consent and opens a wallet", async () => {
    const qr = await ok(call(env.app, S, "GET", `/v1/outlets/${S.outletId}/qr`));
    const info = await ok(call(env.app, null, "GET", `/v1/public/join/${qr.token}`));
    expect(info.notice).toMatch(/STOP/);
    const join = await ok(call(env.app, null, "POST", `/v1/public/join/${qr.token}`, { phone: phone(), name: "QR Guest", acceptRewardsMessages: true, marketing: true }));
    expect(join.bonus).toBe(1); // cafe template: 1 stamp on signup
    const token = join.walletUrl.split("/w/")[1];
    const w = await ok(call(env.app, null, "GET", `/v1/public/wallet/${token}`));
    expect(w).toMatchObject({ firstName: "QR", unit: "stamps", balance: 1, marketingConsent: true });
    expect(w.next.label).toBe("Free regular coffee");
    await ok(call(env.app, null, "POST", `/v1/public/wallet/${token}/consent`, { whatsappMarketing: false }));
    expect((await ok(call(env.app, null, "GET", `/v1/public/wallet/${token}`))).marketingConsent).toBe(false);
  });

  it("rejects forged or tampered tokens", async () => {
    expect((await call(env.app, null, "GET", "/v1/public/wallet/abc.def")).statusCode).toBe(404);
    const qr = await ok(call(env.app, S, "GET", `/v1/outlets/${S.outletId}/qr`));
    const [body, sig] = qr.token.split(".");
    const forged = `${Buffer.from(Buffer.from(body, "base64url").toString().replace("join:", "wallet:")).toString("base64url")}.${sig}`;
    expect((await call(env.app, null, "GET", `/v1/public/wallet/${forged}`)).statusCode).toBe(404);
  });
});

describe("platform", () => {
  it("serves health, readiness, metrics and the OpenAPI spec", async () => {
    expect((await call(env.app, null, "GET", "/healthz")).statusCode).toBe(200);
    expect((await call(env.app, null, "GET", "/readyz")).statusCode).toBe(200);
    expect((await call(env.app, null, "GET", "/metrics")).body).toContain("http_request_duration_seconds");
    const spec = await ok(call(env.app, null, "GET", "/docs/json"));
    expect(spec.openapi).toMatch(/^3\./);
    expect(Object.keys(spec.paths)).toEqual(expect.arrayContaining(["/v1/bills", "/v1/campaigns/estimate", "/v1/export"]));
  });

  it("returns friendly errors for unauthenticated, invalid JSON and validation failures", async () => {
    expect((await call(env.app, null, "GET", "/v1/guests")).json().error.code).toBe("unauthorized");
    const bad = await env.app.inject({ method: "POST", url: "/v1/bills", payload: "{oops", headers: { "content-type": "application/json", cookie: S.cookie } });
    expect(bad.json().error.code).toBe("invalid_json");
    const v = await call(env.app, S, "POST", "/v1/bills", { outletId: "not-a-uuid", totalPaise: -1 });
    expect(v.json().error.code).toBe("validation");
  });
});
