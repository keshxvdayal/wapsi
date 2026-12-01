import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { LedgerError, MemoryLedger, assertBalanced, earnEntries, expireEntries, redeemEntries } from "../src/index.js";

type Op =
  | { t: "earn"; guest: number; units: number; key: number }
  | { t: "redeem"; guest: number; units: number; key: number }
  | { t: "expire"; guest: number; units: number; key: number }
  | { t: "reverse"; pick: number };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ t: fc.constant("earn" as const), guest: fc.integer({ min: 0, max: 3 }), units: fc.integer({ min: 1, max: 500 }), key: fc.integer({ min: 0, max: 40 }) }),
  fc.record({ t: fc.constant("redeem" as const), guest: fc.integer({ min: 0, max: 3 }), units: fc.integer({ min: 1, max: 500 }), key: fc.integer({ min: 0, max: 40 }) }),
  fc.record({ t: fc.constant("expire" as const), guest: fc.integer({ min: 0, max: 3 }), units: fc.integer({ min: 1, max: 200 }), key: fc.integer({ min: 0, max: 40 }) }),
  fc.record({ t: fc.constant("reverse" as const), pick: fc.nat() }),
);

function setup() {
  const l = new MemoryLedger();
  for (const s of ["issued", "redeemed", "expired", "writeoff"]) l.open(s, "system");
  for (let g = 0; g < 4; g++) l.open(`g${g}`, "guest");
  return l;
}

function apply(l: MemoryLedger, op: Op): boolean {
  try {
    if (op.t === "earn") l.post({ idempotencyKey: `earn:${op.guest}:${op.key}:${op.units}`, kind: "earn", entries: earnEntries(`g${op.guest}`, "issued", op.units) });
    else if (op.t === "redeem") l.post({ idempotencyKey: `redeem:${op.guest}:${op.key}:${op.units}`, kind: "redeem", entries: redeemEntries(`g${op.guest}`, "redeemed", op.units) });
    else if (op.t === "expire") l.post({ idempotencyKey: `expire:${op.guest}:${op.key}:${op.units}`, kind: "expire", entries: expireEntries(`g${op.guest}`, "expired", op.units) });
    else {
      const candidates = l.txns.filter((t) => t.kind !== "reverse");
      if (candidates.length) l.reverse(candidates[op.pick % candidates.length]!.id, "writeoff");
    }
    return true;
  } catch (e) {
    if (!(e instanceof LedgerError)) throw e;
    // Refusals (negative balance, double reversal) are expected outcomes.
    expect(["negative_balance", "already_reversed"]).toContain(e.code);
    return false;
  }
}

describe("ledger invariants (property-based)", () => {
  it("guest balances are never negative and the books always sum to zero", () => {
    fc.assert(
      fc.property(fc.array(opArb, { maxLength: 120 }), (ops) => {
        const l = setup();
        for (const op of ops) {
          apply(l, op);
          for (let g = 0; g < 4; g++) expect(l.balance(`g${g}`)).toBeGreaterThanOrEqual(0);
          expect(l.totalBalance()).toBe(0);
        }
        for (const t of l.txns) assertBalanced(t.entries);
      }),
      { numRuns: 400 },
    );
  });

  // A refused posting is not recorded, so a later retry may legitimately succeed.
  // Idempotency is about accepted postings: replaying those must change nothing.
  it("replaying accepted postings is idempotent", () => {
    fc.assert(
      fc.property(fc.array(opArb.filter((o) => o.t !== "reverse"), { maxLength: 80 }), (ops) => {
        const l = setup();
        const accepted = ops.filter((op) => apply(l, op));
        const snapshot = [...l.accounts.values()].map((a) => [a.id, a.balance]);
        const txnCount = l.txns.length;
        for (const op of accepted) apply(l, op);
        expect([...l.accounts.values()].map((a) => [a.id, a.balance])).toEqual(snapshot);
        expect(l.txns.length).toBe(txnCount);
      }),
      { numRuns: 300 },
    );
  });

  it("an earn followed by its reversal nets to zero on every account", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1_000_000 }), fc.integer({ min: 0, max: 1_000_000 }), (units, prior) => {
        const l = setup();
        if (prior > 0) l.post({ idempotencyKey: "prior", kind: "earn", entries: earnEntries("g0", "issued", prior) });
        const before = [...l.accounts.values()].map((a) => [a.id, a.balance]);
        const { txn } = l.post({ idempotencyKey: "e", kind: "earn", entries: earnEntries("g0", "issued", units) });
        const r = l.reverse(txn.id, "writeoff");
        expect(r.shortfall).toBe(0);
        expect([...l.accounts.values()].map((a) => [a.id, a.balance])).toEqual(before);
        // Reversing again is a replay, not a second reversal
        expect(l.reverse(txn.id, "writeoff").replayed).toBe(true);
      }),
    );
  });

  it("a refund after points were spent writes off the shortfall instead of going negative", () => {
    const l = setup();
    const { txn } = l.post({ idempotencyKey: "e", kind: "earn", entries: earnEntries("g0", "issued", 100) });
    l.post({ idempotencyKey: "r", kind: "redeem", entries: redeemEntries("g0", "redeemed", 70) });
    const rev = l.reverse(txn.id, "writeoff");
    expect(rev.shortfall).toBe(70);
    expect(l.balance("g0")).toBe(0);
    expect(l.balance("writeoff")).toBe(-70);
    expect(l.totalBalance()).toBe(0);
  });

  it("rejects malformed postings", () => {
    const l = setup();
    expect(() => l.post({ idempotencyKey: "a", kind: "adjust", entries: [{ accountId: "g0", amount: 5 }, { accountId: "issued", amount: -4 }] })).toThrow(/sum/);
    expect(() => l.post({ idempotencyKey: "b", kind: "adjust", entries: [{ accountId: "g0", amount: 5 }] })).toThrow();
    expect(() => l.post({ idempotencyKey: "c", kind: "adjust", entries: [{ accountId: "g0", amount: 0.5 }, { accountId: "issued", amount: -0.5 }] })).toThrow();
    expect(() => l.post({ idempotencyKey: "d", kind: "adjust", entries: earnEntries("nope", "issued", 1) })).toThrow(/nope/);
    l.post({ idempotencyKey: "e", kind: "earn", entries: earnEntries("g0", "issued", 5) });
    expect(() => l.post({ idempotencyKey: "e", kind: "earn", entries: earnEntries("g0", "issued", 6) })).toThrow(/idempotency/);
    expect(() => l.reverse("missing", "writeoff")).toThrow();
    const rv = l.reverse(l.txns[0]!.id, "writeoff");
    expect(() => l.reverse(rv.txn.id, "writeoff")).toThrow(/reversal/);
    expect(l.open("g0", "guest").balance).toBe(0);
  });
});
