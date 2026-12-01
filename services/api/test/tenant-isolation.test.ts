import { unzipSync, strFromU8 } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTenant } from "@wapsi/db";
import { call, counterBill, liveProgram, makeEnv, ok, phone, signup, type Session, type TestEnv } from "./helpers.js";

let env: TestEnv;
let A: Session;
let B: Session;
let guestA: string;
const phoneA = phone();

beforeAll(async () => {
  env = await makeEnv();
  A = await signup(env.app, "Tenant A Cafe");
  B = await signup(env.app, "Tenant B Diner");
  await liveProgram(env.app, A);
  await liveProgram(env.app, B);
  const bill = await ok(counterBill(env.app, A, { phone: phoneA, totalPaise: 80000, consent: true, name: "Asha A" }));
  guestA = bill.guestId;
  // Populate more of A's tables
  const red = await ok(call(env.app, A, "POST", "/v1/redemptions", { guestId: guestA, outletId: A.outletId, billTotalPaise: 100000, units: 100 }));
  await ok(call(env.app, A, "POST", `/v1/redemptions/${red.redemptionId}/confirm`, { otp: red.devOtp }));
  await ok(call(env.app, A, "POST", "/v1/whatsapp/connect-demo"));
  await ok(call(env.app, A, "POST", "/v1/templates", { name: "hello_a", language: "en", category: "utility", body: "Hi {{1}}, your balance at {{2}} is updated." }));
});
afterAll(() => env.close());

describe("tenant isolation through the API", () => {
  it("B cannot read A's guest by id, list, phone lookup or search", async () => {
    expect((await call(env.app, B, "GET", `/v1/guests/${guestA}`)).statusCode).toBe(404);
    const list = await ok(call(env.app, B, "GET", "/v1/guests"));
    expect(list.items).toHaveLength(0);
    const look = await ok(call(env.app, B, "GET", `/v1/guests/lookup?phone=${phoneA}&outletId=${B.outletId}`));
    expect(look.found).toBe(false);
    expect((await ok(call(env.app, B, "GET", `/v1/guests?phone=${phoneA}`))).items).toHaveLength(0);
  });

  it("B cannot write to A's outlet or guest", async () => {
    const r = await call(env.app, B, "POST", "/v1/bills", { outletId: A.outletId, phone: phone(), totalPaise: 1000 }, { "idempotency-key": "cross-tenant-1" });
    expect(r.statusCode).toBe(404);
    const red = await call(env.app, B, "POST", "/v1/redemptions", { guestId: guestA, outletId: B.outletId, billTotalPaise: 100000, units: 10 });
    expect(red.statusCode).toBeGreaterThanOrEqual(400);
    expect((await call(env.app, B, "DELETE", `/v1/guests/${guestA}`)).statusCode).toBe(404);
    expect((await call(env.app, B, "POST", `/v1/programs/${(await ok(call(env.app, A, "GET", "/v1/programs"))).programs[0].id}/publish`, {})).statusCode).toBe(404);
  });

  it("B's export contains none of A's data", async () => {
    const r = await call(env.app, B, "GET", "/v1/export");
    expect(r.statusCode).toBe(200);
    const files = unzipSync(new Uint8Array(r.rawPayload));
    const all = Object.values(files).map((f) => strFromU8(f)).join("\n");
    expect(all).not.toContain(guestA);
    expect(all).not.toContain(phoneA);
    expect(all).not.toContain(A.outletId);
  });

  it("dashboards and liability are tenant-scoped", async () => {
    const d = await ok(call(env.app, B, "GET", "/v1/dashboard"));
    expect(d.totals.guests).toBe(0);
    const l = await ok(call(env.app, B, "GET", "/v1/liability"));
    expect(l.programs[0].outstandingUnits).toBe(0);
  });
});

describe("tenant isolation at the database", () => {
  it("every table with tenant_id has RLS enabled and a policy", async () => {
    const r = await env.db.query<{ table_name: string; rls: boolean; policies: number }>(
      `select c.table_name, cl.relrowsecurity as rls,
              (select count(*)::int from pg_policies p where p.tablename = c.table_name) as policies
         from information_schema.columns c join pg_class cl on cl.relname = c.table_name
        where c.column_name = 'tenant_id' and c.table_schema = 'public' and cl.relkind = 'r'
          and c.table_name not in ('sessions','feature_flags')`,
    );
    expect(r.rows.length).toBeGreaterThan(25);
    for (const row of r.rows) {
      expect(row.rls, `${row.table_name} must have RLS`).toBe(true);
      expect(row.policies, `${row.table_name} must have a policy`).toBeGreaterThan(0);
    }
  });

  it("no tenant table leaks A's rows into B's context", async () => {
    const tables = (await env.db.query<{ tablename: string }>("select distinct tablename from pg_policies where policyname = 'tenant_isolation' and tablename <> 'organizations'")).rows.map((r) => r.tablename);
    let populated = 0;
    for (const t of tables) {
      const inA = await withTenant(env.db, A.tenantId, async (tx) => (await tx.query<{ n: number }>(`select count(*)::int as n from ${t}`)).rows[0]!.n);
      const leaked = await withTenant(env.db, B.tenantId, async (tx) => (await tx.query<{ n: number }>(`select count(*)::int as n from ${t} where tenant_id = $1`, [A.tenantId])).rows[0]!.n);
      expect(leaked, `table ${t} leaked`).toBe(0);
      if (inA > 0) populated++;
    }
    expect(populated).toBeGreaterThan(12);
  });

  it("the app role sees nothing without a tenant and cannot insert for another tenant", async () => {
    const c = await env.db.connect();
    try {
      await c.query("begin");
      await c.query("set local role wapsi_app");
      expect((await c.query("select count(*)::int as n from guests")).rows[0].n).toBe(0);
      expect((await c.query("select count(*)::int as n from organizations")).rows[0].n).toBe(0);
      await c.query("rollback");
    } finally {
      c.release();
    }
    await expect(
      withTenant(env.db, B.tenantId, (tx) => tx.query("insert into brands (tenant_id, name) values ($1, 'evil')", [A.tenantId])),
    ).rejects.toThrow(/row-level security/);
  });

  it("composite foreign keys stop cross-tenant references even with a forged id", async () => {
    await expect(
      withTenant(env.db, B.tenantId, (tx) =>
        tx.query("insert into bills (tenant_id, outlet_id, guest_id, source, external_id, status, billed_at, total_paise) values ($1,$2,$3,'x','y','paid',now(),1)", [B.tenantId, B.outletId, guestA]),
      ),
    ).rejects.toThrow(/foreign key/);
  });
});
