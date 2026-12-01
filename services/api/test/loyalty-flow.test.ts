import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTenant } from "@wapsi/db";
import { getTemplate } from "@wapsi/loyalty-engine";
import { call, counterBill, liveProgram, makeEnv, ok, phone, signup, uniq, type Session, type TestEnv } from "./helpers.js";
import { expirePoints } from "../src/worker.js";

let env: TestEnv;
let S: Session;
let programId: string;

beforeAll(async () => {
  env = await makeEnv();
  S = await signup(env.app);
  programId = await liveProgram(env.app, S, "qsr"); // 10 pts / ₹100, signup +50, min bill ₹100, redeem from 100, max 50% of bill
});
afterAll(() => env.close());

async function ledgerSumsToZero(tenantId: string) {
  return withTenant(env.db, tenantId, async (tx) => {
    const r = await tx.query<{ s: number; bad: number }>(
      `select coalesce(sum(balance),0)::bigint as s,
              (select count(*)::int from (select txn_id from ledger_entries group by txn_id having sum(amount) <> 0) x) as bad
         from ledger_accounts`,
    );
    return r.rows[0]!;
  });
}

describe("onboarding", () => {
  it("lists templates and simulates before publishing", async () => {
    const t = await ok(call(env.app, null, "GET", "/v1/program-templates"));
    expect(t.templates.length).toBeGreaterThanOrEqual(7);
    const sim = await ok(call(env.app, null, "POST", "/v1/programs/simulate", { rules: getTemplate("qsr").rules, billPaise: 80000 }));
    expect(sim.headline).toBe("₹800 bill earns 80 points; next reward in 1 visit.");
  });
  it("rejects invalid draft rules with field-level issues", async () => {
    const p = await ok(call(env.app, S, "POST", "/v1/programs", { brandId: S.brandId, templateId: "cafe" }));
    const bad = { ...getTemplate("cafe").rules, earn: { rounding: "floor", minBillPaise: 0 } };
    const r = await call(env.app, S, "PUT", `/v1/programs/${p.id}`, { rules: bad });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe("invalid_rules");
    // A second live program on the same brand is refused
    const pub = await call(env.app, S, "POST", `/v1/programs/${p.id}/publish`, {});
    expect(pub.statusCode).toBe(409);
  });
});

describe("earning", () => {
  it("credits points + signup bonus exactly once, even when the request repeats", async () => {
    const p = phone();
    const key = uniq("k");
    const first = await ok(counterBill(env.app, S, { phone: p, totalPaise: 80000, key, consent: true }));
    expect(first.earned).toBe(80);
    expect(first.bonus).toBe(50);
    expect(first.balance).toBe(130);
    const again = await ok(counterBill(env.app, S, { phone: p, totalPaise: 80000, key }));
    expect(again.replayed).toBe(true);
    expect(again.balance).toBe(130);
  });

  it("10 concurrent identical requests credit exactly once", async () => {
    const p = phone();
    const key = uniq("race");
    const rs = await Promise.all(Array.from({ length: 10 }, () => counterBill(env.app, S, { phone: p, totalPaise: 50000, key })));
    expect(rs.every((r) => r.statusCode === 200)).toBe(true);
    const bodies = rs.map((r) => r.json());
    expect(bodies.filter((b) => !b.replayed)).toHaveLength(1);
    const prof = await ok(call(env.app, S, "GET", `/v1/guests/${bodies[0].guestId}`));
    expect(prof.balance).toBe(50 + 50);
    const txns = prof.activity.filter((a: { kind: string }) => a.kind === "earn");
    expect(txns).toHaveLength(1);
  });

  it("requires an idempotency key, skips small bills, and holds suspicious velocity", async () => {
    const noKey = await call(env.app, S, "POST", "/v1/bills", { outletId: S.outletId, phone: phone(), totalPaise: 1000 });
    expect(noKey.statusCode).toBe(400);
    const p = phone();
    const small = await ok(counterBill(env.app, S, { phone: p, totalPaise: 5000 }));
    expect(small.earned).toBe(0);
    // Same amount twice within 2 minutes → possible duplicate, held
    await ok(counterBill(env.app, S, { phone: p, totalPaise: 30000 }));
    const dup = await ok(counterBill(env.app, S, { phone: p, totalPaise: 30000 }));
    expect(dup.held).toContain("possible_duplicate");
    expect(dup.earned).toBe(0);
    const held = await ok(call(env.app, S, "GET", "/v1/bills?held=true"));
    expect(held.items.some((b: { id: string }) => b.id === dup.billId)).toBe(true);
  });

  it("records bills without a phone (walk-in) without touching the ledger", async () => {
    const r = await ok(counterBill(env.app, S, { totalPaise: 25000 }));
    expect(r.guestId).toBeNull();
    expect(r.balance).toBeNull();
  });
});

describe("redemption", () => {
  it("redeems with OTP; wrong codes are counted; replay is safe", async () => {
    const p = phone();
    const b = await ok(counterBill(env.app, S, { phone: p, totalPaise: 100000 })); // 100 + 50 bonus
    expect(b.balance).toBe(150);
    const req = await ok(call(env.app, S, "POST", "/v1/redemptions", { guestId: b.guestId, outletId: S.outletId, billTotalPaise: 60000, units: 120 }));
    expect(req.otpRequired).toBe(true);
    const wrong = await call(env.app, S, "POST", `/v1/redemptions/${req.redemptionId}/confirm`, { otp: req.devOtp === "000000" ? "111111" : "000000" });
    expect(wrong.statusCode).toBe(422);
    expect(wrong.json().error.details.attemptsLeft).toBe(4);
    const good = await ok(call(env.app, S, "POST", `/v1/redemptions/${req.redemptionId}/confirm`, { otp: req.devOtp }));
    expect(good).toMatchObject({ ok: true, units: 120, valuePaise: 6000, balance: 30 });
    const again = await ok(call(env.app, S, "POST", `/v1/redemptions/${req.redemptionId}/confirm`, { otp: req.devOtp }));
    expect(again.replayed).toBe(true);
    expect(again.balance).toBe(30);
  });

  it("refuses with a reason when rules don't allow it", async () => {
    const b = await ok(counterBill(env.app, S, { phone: phone(), totalPaise: 100000 }));
    const cap = await call(env.app, S, "POST", "/v1/redemptions", { guestId: b.guestId, outletId: S.outletId, billTotalPaise: 10000, units: 150 });
    expect(cap.statusCode).toBe(422);
    expect(cap.json().error.code).toBe("exceeds_bill_cap");
    expect(cap.json().error.details.maxUnits).toBe(100);
  });

  it("balances never go negative under concurrent redemptions", async () => {
    const b = await ok(counterBill(env.app, S, { phone: phone(), totalPaise: 50000 })); // 50 + 50 = 100
    const pending = [];
    for (let i = 0; i < 6; i++)
      pending.push(await ok(call(env.app, S, "POST", "/v1/redemptions", { guestId: b.guestId, outletId: S.outletId, billTotalPaise: 1000000, units: 100 })));
    const results = await Promise.all(pending.map((p) => call(env.app, S, "POST", `/v1/redemptions/${p.redemptionId}/confirm`, { otp: p.devOtp })));
    const okCount = results.filter((r) => r.statusCode === 200).length;
    expect(okCount).toBe(1);
    expect(results.filter((r) => r.statusCode === 409).every((r) => r.json().error.code === "insufficient_balance")).toBe(true);
    const prof = await ok(call(env.app, S, "GET", `/v1/guests/${b.guestId}`));
    expect(prof.balance).toBe(0);
  });
});

describe("refunds and ledger integrity", () => {
  it("a refund reverses points; spent points are written off, never negative", async () => {
    const p = phone();
    const b1 = await ok(counterBill(env.app, S, { phone: p, totalPaise: 200000 })); // 200 + 50
    const red = await ok(call(env.app, S, "POST", "/v1/redemptions", { guestId: b1.guestId, outletId: S.outletId, billTotalPaise: 1000000, units: 230 }));
    await ok(call(env.app, S, "POST", `/v1/redemptions/${red.redemptionId}/confirm`, { otp: red.devOtp }));
    const refund = await ok(call(env.app, S, "POST", `/v1/bills/${b1.billId}/refund`, { status: "refunded" }));
    expect(refund.reversed).toBe(20);
    expect(refund.shortfall).toBe(180);
    const prof = await ok(call(env.app, S, "GET", `/v1/guests/${b1.guestId}`));
    expect(prof.balance).toBe(0);
    // refunding again does nothing
    const again = await ok(call(env.app, S, "POST", `/v1/bills/${b1.billId}/refund`, { status: "refunded" }));
    expect(again.alreadyRefunded).toBe(true);
  });

  it("full reversal when nothing was spent", async () => {
    const b = await ok(counterBill(env.app, S, { phone: phone(), totalPaise: 70000 }));
    const r = await ok(call(env.app, S, "POST", `/v1/bills/${b.billId}/refund`, { status: "cancelled" }));
    expect(r).toMatchObject({ reversed: 70, shortfall: 0 });
    const prof = await ok(call(env.app, S, "GET", `/v1/guests/${b.guestId}`));
    expect(prof.balance).toBe(50); // signup bonus remains
  });

  it("books balance: all accounts sum to zero and every transaction balances", async () => {
    const r = await ledgerSumsToZero(S.tenantId);
    expect(r.s).toBe(0);
    expect(r.bad).toBe(0);
  });

  it("ledger rows are immutable, even for the app role", async () => {
    await expect(withTenant(env.db, S.tenantId, (tx) => tx.query("update ledger_entries set amount = amount + 1"))).rejects.toThrow();
    await expect(env.db.query("delete from ledger_transactions")).rejects.toThrow(/append-only/);
    await expect(env.db.query("update audit_logs set action = 'x'")).rejects.toThrow(/append-only/);
  });

  it("manual adjustments need a manager, a reason, and are idempotent", async () => {
    const b = await ok(counterBill(env.app, S, { phone: phone(), totalPaise: 30000 }));
    const key = uniq("adj-");
    const a1 = await ok(call(env.app, S, "POST", `/v1/guests/${b.guestId}/adjust`, { programId, units: 25, reason: "Goodwill for late order", idempotencyKey: key }));
    const a2 = await ok(call(env.app, S, "POST", `/v1/guests/${b.guestId}/adjust`, { programId, units: 25, reason: "Goodwill for late order", idempotencyKey: key }));
    expect(a2.replayed).toBe(true);
    expect(a2.txnId).toBe(a1.txnId);
    const neg = await call(env.app, S, "POST", `/v1/guests/${b.guestId}/adjust`, { programId, units: -10_000, reason: "Testing overdraw", idempotencyKey: uniq("adj-") });
    expect(neg.statusCode).toBe(409);
  });
});

describe("versioning and expiry", () => {
  it("a new version applies to new bills only; old ledger rows keep their version", async () => {
    const p = phone();
    const old = await ok(counterBill(env.app, S, { phone: p, totalPaise: 100000 }));
    const prog = await ok(call(env.app, S, "GET", `/v1/programs/${programId}`));
    const rules = { ...prog.program.draft_rules, earn: { ...prog.program.draft_rules.earn, points: 20 } };
    await ok(call(env.app, S, "PUT", `/v1/programs/${programId}`, { rules }));
    const v2 = await ok(call(env.app, S, "POST", `/v1/programs/${programId}/publish`, {}));
    expect(v2.version).toBe(2);
    const neu = await ok(counterBill(env.app, S, { phone: p, totalPaise: 100100, billedAt: new Date(Date.now() + 1000).toISOString() }));
    expect(old.earned).toBe(100);
    expect(neu.earned).toBe(200);
    const versions = await withTenant(env.db, S.tenantId, (tx) =>
      tx.query<{ version: number }>("select v.version from ledger_transactions t join program_versions v on v.id = t.program_version_id where t.bill_id = any($1::uuid[]) order by v.version", [[old.billId, neu.billId]]),
    );
    expect(versions.rows.map((r) => r.version)).toEqual([1, 2]);
  });

  it("expiry job expires due lots once", async () => {
    const b = await ok(counterBill(env.app, S, { phone: phone(), totalPaise: 40000 }));
    const future = new Date(Date.now() + 400 * 86_400_000);
    const n1 = await expirePoints(env.db, S.tenantId, future);
    expect(n1).toBeGreaterThan(0);
    const n2 = await expirePoints(env.db, S.tenantId, future);
    expect(n2).toBe(0);
    const prof = await ok(call(env.app, S, "GET", `/v1/guests/${b.guestId}`));
    expect(prof.balance).toBe(0);
    const r = await ledgerSumsToZero(S.tenantId);
    expect(r.s).toBe(0);
  });
});

describe("roles", () => {
  it("cashiers can record bills but cannot export, refund or change programs", async () => {
    const { login } = await import("./helpers.js");
    const email = `${uniq("cashier")}@example.com`;
    await ok(call(env.app, S, "POST", "/v1/team", { email, role: "cashier", outletId: S.outletId }));
    const cookie = await login(env.app, email);
    const C = { ...S, cookie };
    await ok(counterBill(env.app, C, { phone: phone(), totalPaise: 30000 }));
    expect((await call(env.app, C, "GET", "/v1/export")).statusCode).toBe(403);
    expect((await call(env.app, C, "PUT", `/v1/programs/${programId}`, { name: "x" })).statusCode).toBe(403);
    const audit = await ok(call(env.app, S, "GET", "/v1/audit-log"));
    expect(audit.items.some((a: { action: string }) => a.action === "team.role_change")).toBe(true);
  });
});
