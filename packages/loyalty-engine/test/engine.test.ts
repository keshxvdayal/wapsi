import { describe, expect, it } from "vitest";
import {
  PROGRAM_TEMPLATES,
  checkRedemption,
  computeEarn,
  divRound,
  effectiveRewardRateBps,
  eligibleAmount,
  formatINR,
  fraudFlags,
  getTemplate,
  istMonthEnd,
  lotExpiry,
  maxUnitsForBill,
  resolveTier,
  simulate,
  summariseLiability,
  unitsExpiringSoon,
  unitsToExpire,
  validateRules,
  type ProgramRules,
} from "../src/index.js";

const qsr = () => getTemplate("qsr").rules;

describe("money", () => {
  it("rounds integer division by mode", () => {
    expect(divRound(7n, 2n, "floor")).toBe(3n);
    expect(divRound(7n, 2n, "ceil")).toBe(4n);
    expect(divRound(7n, 2n, "round")).toBe(4n);
    expect(divRound(5n, 3n, "round")).toBe(2n);
    expect(divRound(4n, 3n, "round")).toBe(1n);
    expect(divRound(6n, 3n, "ceil")).toBe(2n);
    expect(() => divRound(1n, 0n, "floor")).toThrow();
    expect(() => divRound(-1n, 2n, "floor")).toThrow();
  });
  it("formats INR with Indian grouping", () => {
    expect(formatINR(80000)).toBe("₹800");
    expect(formatINR(12345678)).toBe("₹1,23,456.78");
    expect(formatINR(100, { keepZeroDecimals: true })).toBe("₹1.00");
    expect(formatINR(-5050)).toBe("-₹50.50");
    expect(formatINR(1000000000)).toBe("₹1,00,00,000");
  });
});

describe("rules validation", () => {
  it("accepts every shipped template", () => {
    for (const t of PROGRAM_TEMPLATES) {
      const v = validateRules(t.rules);
      expect(v.ok, `${t.id}: ${JSON.stringify(!v.ok && v.issues)}`).toBe(true);
    }
  });
  it("rejects unknown fields and bad shapes", () => {
    const v = validateRules({ ...qsr(), hacked: true });
    expect(v.ok).toBe(false);
    expect(validateRules({}).ok).toBe(false);
  });
  it("runs cross-field checks", () => {
    const r = qsr();
    delete r.earn.points;
    const v = validateRules(r);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.issues[0]!.path).toBe("/earn");

    const s = getTemplate("cafe").rules;
    delete s.redemption.stampReward;
    expect(validateRules(s).ok).toBe(false);

    const c = getTemplate("fine_dining").rules;
    c.redemption.unitValuePaise = 2;
    expect(validateRules(c).ok).toBe(false);

    const e = qsr();
    e.expiry = { mode: "fixed_days" };
    expect(validateRules(e).ok).toBe(false);
    e.expiry = { mode: "month_end" };
    expect(validateRules(e).ok).toBe(false);

    const w = getTemplate("bar").rules;
    w.redemption.windows = [{ days: [1], startMinute: 600, endMinute: 500 }];
    expect(validateRules(w).ok).toBe(false);

    const t = qsr();
    t.tiers = [{ name: "X", multiplierBps: 12000 }];
    expect(validateRules(t).ok).toBe(false);

    const pv = getTemplate("bar").rules;
    delete pv.earn.pointsPerVisit;
    expect(validateRules(pv).ok).toBe(false);
    const sc = getTemplate("cafe").rules;
    delete sc.earn.stampsPerVisit;
    expect(validateRules(sc).ok).toBe(false);
    const cb = getTemplate("fine_dining").rules;
    delete cb.earn.cashbackBps;
    expect(validateRules(cb).ok).toBe(false);
  });
});

describe("eligible amount", () => {
  it("excludes taxes, delivery and service charge from totals", () => {
    const r = qsr();
    expect(eligibleAmount(r, { totalPaise: 100000, taxPaise: 5000, deliveryPaise: 3000, serviceChargePaise: 2000 })).toBe(90000);
  });
  it("uses items, skipping discounted items and excluded categories", () => {
    const r = qsr();
    r.exclusions.categories = ["Alcohol"];
    const amt = eligibleAmount(r, {
      totalPaise: 120000,
      taxPaise: 6000,
      items: [
        { name: "Burger", category: "Food", amountPaise: 50000 },
        { name: "Beer", category: " alcohol ", amountPaise: 40000 },
        { name: "Fries", category: "Food", amountPaise: 20000, discounted: true },
      ],
    });
    expect(amt).toBe(50000);
  });
  it("adds non-excluded charges back for item bills and never exceeds the total", () => {
    const r = qsr();
    r.exclusions = { taxes: false, deliveryCharges: false, serviceCharges: false, discountedItems: false, categories: [] };
    expect(eligibleAmount(r, { totalPaise: 11000, taxPaise: 500, deliveryPaise: 300, serviceChargePaise: 200, items: [{ name: "A", amountPaise: 10000 }] })).toBe(11000);
    expect(eligibleAmount(r, { totalPaise: 5000, items: [{ name: "A", amountPaise: 10000 }] })).toBe(5000);
  });
  it("clamps at zero and rejects bad amounts", () => {
    expect(eligibleAmount(qsr(), { totalPaise: 100, taxPaise: 500 })).toBe(0);
    expect(() => eligibleAmount(qsr(), { totalPaise: 10.5 })).toThrow();
    expect(() => eligibleAmount(qsr(), { totalPaise: 100, items: [{ name: "x", amountPaise: -1 }] })).toThrow();
  });
});

describe("earn", () => {
  it("points on spend: ₹800 earns 80 points at 10 per ₹100", () => {
    expect(computeEarn(qsr(), { totalPaise: 80000 }).units).toBe(80);
  });
  it("respects minimum bill and zero eligible", () => {
    expect(computeEarn(qsr(), { totalPaise: 5000 }).reason).toBe("below_minimum");
    expect(computeEarn(qsr(), { totalPaise: 0 }).reason).toBe("zero_eligible");
  });
  it("applies rounding mode", () => {
    const r = qsr();
    r.earn.minBillPaise = 0;
    expect(computeEarn(r, { totalPaise: 15050 }).units).toBe(15);
    r.earn.rounding = "ceil";
    expect(computeEarn(r, { totalPaise: 15050 }).units).toBe(16);
  });
  it("applies tier multiplier and per-bill cap", () => {
    const r = getTemplate("casual_dining").rules;
    const gold = { rollingSpendPaise: 3000000, rollingVisits: 3 };
    const e = computeEarn(r, { totalPaise: 100000 }, gold);
    expect(e.units).toBe(75);
    expect(e.baseUnits).toBe(50);
    expect(e.tierName).toBe("Gold");
    r.earn.maxPerBill = 60;
    const c = computeEarn(r, { totalPaise: 100000 }, gold);
    expect(c.units).toBe(60);
    expect(c.cappedByMaxPerBill).toBe(true);
  });
  it("per visit, stamps and cashback", () => {
    const bar = getTemplate("bar").rules;
    expect(computeEarn(bar, { totalPaise: 150000 }).units).toBe(50);
    const cafe = getTemplate("cafe").rules;
    expect(computeEarn(cafe, { totalPaise: 20000 }, { rollingSpendPaise: 1e9, rollingVisits: 100 }).units).toBe(1);
    const fd = getTemplate("fine_dining").rules;
    expect(computeEarn(fd, { totalPaise: 500000 }).units).toBe(20000); // 4% of ₹5,000 = ₹200
  });
});

describe("tiers", () => {
  it("picks highest qualifying tier by spend or visits", () => {
    const tiers = [
      { name: "Silver", thresholdVisits: 5, multiplierBps: 12000 },
      { name: "Gold", thresholdPaise: 1000000, multiplierBps: 15000 },
    ];
    expect(resolveTier({ tiers }, { rollingSpendPaise: 0, rollingVisits: 6 }).name).toBe("Silver");
    expect(resolveTier({ tiers }, { rollingSpendPaise: 2000000, rollingVisits: 6 }).name).toBe("Gold");
    expect(resolveTier({ tiers }, { rollingSpendPaise: 0, rollingVisits: 0 }).multiplierBps).toBe(10000);
    expect(resolveTier({ tiers }).name).toBeNull();
  });
});

describe("redemption", () => {
  const at = new Date("2026-12-02T08:00:00Z"); // Wed 13:30 IST
  it("allows within balance, minimum and bill cap", () => {
    const d = checkRedemption(qsr(), { balanceUnits: 500, billTotalPaise: 100000, requestedUnits: 200, outletId: "o1", at });
    expect(d).toEqual({ ok: true, units: 200, valuePaise: 10000, rewardName: null });
  });
  it("refuses with reasons", () => {
    const r = qsr();
    const base = { balanceUnits: 500, billTotalPaise: 100000, outletId: "o1", at };
    expect(checkRedemption(r, { ...base, requestedUnits: 50 })).toMatchObject({ ok: false, reason: "below_minimum" });
    expect(checkRedemption(r, { ...base, requestedUnits: 600 })).toMatchObject({ ok: false, reason: "insufficient_balance" });
    expect(checkRedemption(r, { ...base, billTotalPaise: 20000, requestedUnits: 300 })).toMatchObject({ ok: false, reason: "exceeds_bill_cap", maxUnits: 200 });
    expect(checkRedemption(r, { ...base, requestedUnits: 0 })).toMatchObject({ ok: false, reason: "invalid_amount" });
    r.redemption.outletIds = ["o2"];
    expect(checkRedemption(r, { ...base, requestedUnits: 200 })).toMatchObject({ ok: false, reason: "outlet_not_allowed" });
  });
  it("enforces IST redemption windows", () => {
    const bar = getTemplate("bar").rules; // Mon–Thu 16:00–20:00 IST
    const base = { balanceUnits: 1000, billTotalPaise: 200000, requestedUnits: 200, outletId: "o1" };
    expect(checkRedemption(bar, { ...base, at: new Date("2026-12-02T11:00:00Z") }).ok).toBe(true); // Wed 16:30 IST
    expect(checkRedemption(bar, { ...base, at: new Date("2026-12-02T08:00:00Z") })).toMatchObject({ reason: "outside_window" });
    expect(checkRedemption(bar, { ...base, at: new Date("2026-12-05T11:00:00Z") })).toMatchObject({ reason: "outside_window" }); // Sat
  });
  it("stamp card consumes exactly the stamps required", () => {
    const cafe = getTemplate("cafe").rules;
    const ok = checkRedemption(cafe, { balanceUnits: 7, billTotalPaise: 0, requestedUnits: 0, outletId: "o", at });
    expect(ok).toEqual({ ok: true, units: 6, valuePaise: 18000, rewardName: "Free regular coffee" });
    expect(checkRedemption(cafe, { balanceUnits: 5, billTotalPaise: 0, requestedUnits: 0, outletId: "o", at }).ok).toBe(false);
  });
  it("computes max units for a bill", () => {
    expect(maxUnitsForBill(qsr(), 100000)).toBe(1000);
  });
});

describe("expiry", () => {
  const d = (s: string) => new Date(s);
  it("computes lot expiry per mode", () => {
    const r = qsr();
    expect(lotExpiry(r, d("2026-01-01T00:00:00Z"))!.toISOString()).toBe("2026-06-30T00:00:00.000Z");
    expect(lotExpiry({ expiry: { mode: "none" } }, d("2026-01-01T00:00:00Z"))).toBeNull();
    expect(lotExpiry({ expiry: { mode: "rolling_days", days: 5 } }, d("2026-01-01T00:00:00Z"))).toBeNull();
    // Month end in IST: earned 31 Jan 20:00 UTC = 1 Feb IST, so same-month expiry is end of Feb IST
    expect(lotExpiry({ expiry: { mode: "month_end", months: 0 } }, d("2026-01-31T20:00:00Z"))!.toISOString()).toBe("2026-02-28T18:30:00.000Z");
    expect(istMonthEnd(d("2026-12-15T00:00:00Z"), 0).toISOString()).toBe("2026-12-31T18:30:00.000Z");
  });
  it("expires remaining units of due lots after FIFO consumption", () => {
    const lots = [
      { units: 100, expiresAt: d("2026-02-01T00:00:00Z") },
      { units: 50, expiresAt: d("2026-06-01T00:00:00Z") },
    ];
    const base = { lots, consumedUnits: 30, expiredUnits: 0, balance: 120, lastActivityAt: null, now: d("2026-03-01T00:00:00Z") };
    const r = qsr();
    expect(unitsToExpire(r, base)).toBe(70);
    expect(unitsToExpire(r, { ...base, expiredUnits: 70, balance: 50 })).toBe(0); // idempotent re-run
    expect(unitsToExpire(r, { ...base, balance: 0 })).toBe(0);
    expect(unitsToExpire({ expiry: { mode: "none" } }, base)).toBe(0);
    expect(unitsExpiringSoon({ ...base, now: d("2026-01-20T00:00:00Z") }, 30)).toBe(70);
  });
  it("rolling expiry clears the whole balance after inactivity", () => {
    const r = { expiry: { mode: "rolling_days" as const, days: 90 } };
    const base = { lots: [], consumedUnits: 0, expiredUnits: 0, balance: 40, lastActivityAt: d("2026-01-01T00:00:00Z"), now: d("2026-03-01T00:00:00Z") };
    expect(unitsToExpire(r, base)).toBe(0);
    expect(unitsToExpire(r, { ...base, now: d("2026-04-02T00:00:00Z") })).toBe(40);
    expect(unitsToExpire(r, { ...base, lastActivityAt: null })).toBe(0);
  });
});

describe("simulator", () => {
  it("produces the headline from the brief", () => {
    const r = qsr();
    const s = simulate(r, { billPaise: 80000, balanceBefore: 0 });
    expect(s.headline).toBe("₹800 bill earns 80 points; next reward in 1 visit.");
    expect(s.whatsappPreview).toContain("Reply STOP");
    expect(s.effectiveRewardRateBps).toBe(500);
    expect(s.costWarning).toBe(false);
  });
  it("handles stamps, ready rewards and below-minimum bills", () => {
    const cafe = getTemplate("cafe").rules;
    const s = simulate(cafe, { billPaise: 20000, balanceBefore: 2, guestName: "Asha", restaurantName: "Brew Lab" });
    expect(s.visitsToNextReward).toBe(3);
    expect(s.whatsappPreview).toContain("Asha");
    expect(simulate(cafe, { billPaise: 20000, balanceBefore: 5 }).visitsToNextReward).toBe(0);
    const low = simulate(qsr(), { billPaise: 5000 });
    expect(low.visitsToNextReward).toBeNull();
    expect(low.whatsappPreview).toContain("Bills above");
  });
  it("flags expensive rules", () => {
    const r = qsr();
    r.earn.points = 30;
    expect(simulate(r, { billPaise: 80000 }).costWarning).toBe(true);
  });
  it("computes effective rate for every program kind", () => {
    expect(effectiveRewardRateBps(getTemplate("cafe").rules, 20000)).toBe(1500); // ₹180 reward over 6 visits × ₹200
    expect(effectiveRewardRateBps(getTemplate("fine_dining").rules, 500000)).toBe(400);
    expect(effectiveRewardRateBps(getTemplate("bar").rules, 200000)).toBe(250);
    expect(effectiveRewardRateBps(qsr(), 0)).toBe(0);
    const noReward = getTemplate("cafe").rules;
    delete noReward.redemption.stampReward;
    expect(effectiveRewardRateBps(noReward, 1000)).toBe(0);
  });
  it("labels cashback in rupees", () => {
    const s = simulate(getTemplate("fine_dining").rules, { billPaise: 500000 });
    expect(s.headline).toContain("₹200");
  });
});

describe("liability and fraud", () => {
  it("summarises liability with a warning above threshold", () => {
    const s = summariseLiability({ outstandingUnits: 1000, unitValuePaise: 50, issuedUnits: 4000, redeemedUnits: 1000, expiringSoonUnits: 100, revenuePaise: 500000, costWarningBps: 800 });
    expect(s.outstandingValuePaise).toBe(50000);
    expect(s.redemptionRateBps).toBe(2500);
    expect(s.rewardCostBps).toBe(1000);
    expect(s.warning).toBe(true);
    expect(s.explanation).toContain("above");
    const ok = summariseLiability({ outstandingUnits: 0, unitValuePaise: 1, issuedUnits: 0, redeemedUnits: 0, expiringSoonUnits: 0, revenuePaise: 0, costWarningBps: 800 });
    expect(ok.warning).toBe(false);
    expect(ok.explanation).toContain("within");
  });
  it("flags velocity and duplicates", () => {
    const rules = { fraud: { maxBillsPerHour: 2, duplicateWindowSeconds: 120 } } as Pick<ProgramRules, "fraud">;
    const now = new Date("2026-12-01T10:00:00Z");
    const ago = (s: number) => new Date(now.getTime() - s * 1000);
    expect(fraudFlags(rules, [], { totalPaise: 100, billedAt: now })).toEqual([]);
    expect(fraudFlags(rules, [{ totalPaise: 1, billedAt: ago(600) }, { totalPaise: 2, billedAt: ago(1200) }], { totalPaise: 100, billedAt: now })).toEqual(["velocity"]);
    expect(fraudFlags(rules, [{ totalPaise: 100, billedAt: ago(60) }], { totalPaise: 100, billedAt: now })).toEqual(["possible_duplicate"]);
  });
});
