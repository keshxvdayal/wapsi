import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signWebhook } from "@wapsi/pos-adapters";
import { call, liveProgram, makeEnv, ok, phone, signup, type Session, type TestEnv } from "./helpers.js";

let env: TestEnv;
let S: Session;

beforeAll(async () => {
  env = await makeEnv();
  S = await signup(env.app);
  // POS timestamps have 1-second precision; make the program effective a little earlier.
  await liveProgram(env.app, S, "qsr", new Date(Date.now() - 3600_000).toISOString());
});
afterAll(() => env.close());

function post(url: string, body: unknown, secret: string, at = new Date()) {
  const raw = JSON.stringify(body);
  return env.app.inject({ method: "POST", url, payload: raw, headers: { "content-type": "application/json", "x-wapsi-signature": signWebhook(secret, raw, at) } });
}

describe("generic POS webhook", () => {
  it("creates guests and credits points idempotently; rejects bad or old signatures", async () => {
    const integ = await ok(call(env.app, S, "POST", "/v1/integrations", { outletId: S.outletId, source: "generic" }));
    const p = phone();
    const body = { bills: [{ external_id: "POS-1001", billed_at: new Date().toISOString(), total_paise: 90000, tax_paise: 5000, customer: { phone: p, name: "Kiran" } }] };
    const r1 = await post(integ.webhookUrl, body, integ.signingSecret);
    expect(r1.statusCode).toBe(200);
    expect(r1.json().results[0]).toMatchObject({ ok: true, replayed: false, earned: 85 });
    const r2 = await post(integ.webhookUrl, body, integ.signingSecret);
    expect(r2.json().results[0]).toMatchObject({ ok: true, replayed: true, earned: 0 });

    expect((await post(integ.webhookUrl, body, "wrong-secret")).statusCode).toBe(401);
    expect((await post(integ.webhookUrl, body, integ.signingSecret, new Date(Date.now() - 10 * 60_000))).statusCode).toBe(401);
    const tampered = await env.app.inject({ method: "POST", url: integ.webhookUrl, payload: JSON.stringify({ ...body, x: 1 }), headers: { "content-type": "application/json", "x-wapsi-signature": signWebhook(integ.signingSecret, JSON.stringify(body)) } });
    expect(tampered.statusCode).toBe(401);

    const health = await ok(call(env.app, S, "GET", "/v1/integrations"));
    const h = health.integrations.find((i: { id: string }) => i.id === integ.id);
    expect(h.bills_received).toBe(1);
    expect(h.error_count).toBe(3);
  });
});

describe("Petpooja (provisional) adapter", () => {
  it("is blocked until the feature flag is enabled", async () => {
    const r = await call(env.app, S, "POST", "/v1/integrations", { outletId: S.outletId, source: "petpooja" });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe("adapter_not_available");
  });

  it("ingests Petpooja-style bills idempotently and reverses on refund status", async () => {
    await env.db.query("insert into feature_flags (key, tenant_id, enabled) values ('adapter.petpooja', $1, true)", [S.tenantId]);
    const integ = await ok(call(env.app, S, "POST", "/v1/integrations", { outletId: S.outletId, source: "petpooja" }));
    const p = phone();
    const istNow = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 19).replace("T", " ");
    const order = { order_id: 777, created_on: istNow, status: "Success", order_type: "Dine In", total: "650.00", tax_total: "50.00", customer: { name: "Meera", phone: p } };
    const r1 = await post(integ.webhookUrl, { orders: [order] }, integ.signingSecret);
    expect(r1.json().results[0]).toMatchObject({ ok: true, earned: 60 });
    const r2 = await post(integ.webhookUrl, { orders: [order] }, integ.signingSecret);
    expect(r2.json().results[0].replayed).toBe(true);
    const refund = await post(integ.webhookUrl, { orders: [{ ...order, status: "Refunded" }] }, integ.signingSecret);
    expect(refund.json().results[0].ok).toBe(true);
    const g = await ok(call(env.app, S, "GET", `/v1/guests/lookup?phone=${p}&outletId=${S.outletId}`));
    expect(g.balance).toBe(50); // signup bonus stays, bill points reversed
    const bad = await post(integ.webhookUrl, { orders: [{ order_id: 1, created_on: "nope" }] }, integ.signingSecret);
    expect(bad.statusCode).toBe(400);
  });
});

describe("CSV import", () => {
  it("suggests a mapping, previews with masked phones, imports and is idempotent", async () => {
    const p1 = phone(), p2 = phone();
    const csv = ["Bill No,Mobile,Bill Amount,Bill Date,Customer Name,DOB", `B1,${p1},800,01/11/2026 13:00,Ravi,15/08/1990`, `B2,${p2},"1,250.50",02/11/2026,Sana,`, "B3,12345,100,02/11/2026,Bad,"].join("\n");
    const preview = await ok(call(env.app, S, "POST", "/v1/ingest/csv", { outletId: S.outletId, csv }));
    expect(preview.mapping).toMatchObject({ phone: "Mobile", amount: "Bill Amount", externalId: "Bill No" });
    expect(preview.rows).toBe(2);
    expect(preview.preview[0].guest.phone).toMatch(/^●+\d{4}$/);
    expect(preview.issues[0].index).toBe(4);

    const imp = await ok(call(env.app, S, "POST", "/v1/ingest/csv", { outletId: S.outletId, csv, dryRun: false }));
    expect(imp.imported).toBe(2);
    expect(imp.earned).toBe(80 + 125);
    const again = await ok(call(env.app, S, "POST", "/v1/ingest/csv", { outletId: S.outletId, csv, dryRun: false }));
    expect(again).toMatchObject({ imported: 0, replayed: 2, earned: 0 });
    const g = await ok(call(env.app, S, "GET", `/v1/guests/lookup?phone=${p1}&outletId=${S.outletId}`));
    expect(g.guest.birthday).toBe("08-15");
  });

  it("asks for a mapping when headers are unrecognisable", async () => {
    const r = await ok(call(env.app, S, "POST", "/v1/ingest/csv", { outletId: S.outletId, csv: "a,b\n1,2" }));
    expect(r.needsMapping).toBe(true);
  });
});
