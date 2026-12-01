import { assertPaise, divRound, toSafeNumber } from "./money.js";
import type { ProgramRules } from "./rules.js";
import { resolveTier, type TierStanding } from "./tiers.js";

export interface BillItemInput {
  name: string;
  category?: string | null;
  amountPaise: number;
  discounted?: boolean;
}

export interface BillInput {
  totalPaise: number;
  taxPaise?: number;
  deliveryPaise?: number;
  serviceChargePaise?: number;
  /** When items are present, eligibility is computed from items (pre-tax). */
  items?: BillItemInput[];
}

/** Spend that counts toward earning, after the owner's exclusions. Never negative. */
export function eligibleAmount(rules: ProgramRules, bill: BillInput): number {
  assertPaise(bill.totalPaise, "totalPaise");
  const tax = bill.taxPaise ?? 0;
  const delivery = bill.deliveryPaise ?? 0;
  const service = bill.serviceChargePaise ?? 0;
  const ex = rules.exclusions;
  const excludedCats = new Set(ex.categories.map((c) => c.trim().toLowerCase()));

  let base: number;
  if (bill.items && bill.items.length > 0) {
    base = 0;
    for (const it of bill.items) {
      assertPaise(it.amountPaise, `item ${it.name}`);
      if (ex.discountedItems && it.discounted) continue;
      if (it.category && excludedCats.has(it.category.trim().toLowerCase())) continue;
      base += it.amountPaise;
    }
    // Items are pre-tax: add charges back only when they are *not* excluded.
    if (!ex.taxes) base += tax;
    if (!ex.deliveryCharges) base += delivery;
    if (!ex.serviceCharges) base += service;
  } else {
    base = bill.totalPaise;
    if (ex.taxes) base -= tax;
    if (ex.deliveryCharges) base -= delivery;
    if (ex.serviceCharges) base -= service;
  }
  return Math.max(0, Math.min(base, bill.totalPaise));
}

export interface EarnResult {
  /** Units credited: points, stamps or paise (cashback) */
  units: number;
  eligiblePaise: number;
  baseUnits: number;
  multiplierBps: number;
  tierName: string | null;
  cappedByMaxPerBill: boolean;
  reason: "earned" | "below_minimum" | "zero_eligible";
}

/**
 * Units earned for one bill. Pure and deterministic.
 * Tier multiplier is applied once to the exact (unrounded) product, then rounded.
 */
export function computeEarn(rules: ProgramRules, bill: BillInput, standing?: TierStanding): EarnResult {
  const eligiblePaise = eligibleAmount(rules, bill);
  const tier = resolveTier(rules, standing);
  const mult = BigInt(tier.multiplierBps);
  const base = {
    eligiblePaise,
    multiplierBps: tier.multiplierBps,
    tierName: tier.name,
    cappedByMaxPerBill: false,
  };
  if (eligiblePaise === 0) return { ...base, units: 0, baseUnits: 0, reason: "zero_eligible" };
  if (eligiblePaise < rules.earn.minBillPaise) return { ...base, units: 0, baseUnits: 0, reason: "below_minimum" };

  const e = BigInt(eligiblePaise);
  const mode = rules.earn.rounding;
  let baseUnits: bigint;
  let units: bigint;
  switch (rules.kind) {
    case "points_on_spend": {
      const pts = BigInt(rules.earn.points ?? 0);
      const block = BigInt(rules.earn.blockPaise ?? 1);
      baseUnits = divRound(e * pts, block, mode);
      units = divRound(e * pts * mult, block * 10000n, mode);
      break;
    }
    case "points_per_visit": {
      baseUnits = BigInt(rules.earn.pointsPerVisit ?? 0);
      units = divRound(baseUnits * mult, 10000n, mode);
      break;
    }
    case "stamp_card": {
      // Stamps are whole visits; tiers don't multiply stamps.
      baseUnits = BigInt(rules.earn.stampsPerVisit ?? 1);
      units = baseUnits;
      break;
    }
    case "cashback": {
      const bps = BigInt(rules.earn.cashbackBps ?? 0);
      baseUnits = divRound(e * bps, 10000n, mode);
      units = divRound(e * bps * mult, 100000000n, mode);
      break;
    }
  }
  let out = toSafeNumber(units);
  let capped = false;
  if (rules.earn.maxPerBill !== undefined && out > rules.earn.maxPerBill) {
    out = rules.earn.maxPerBill;
    capped = true;
  }
  return { ...base, units: out, baseUnits: toSafeNumber(baseUnits), cappedByMaxPerBill: capped, reason: "earned" };
}

export type BonusEvent = keyof ProgramRules["bonuses"];

export function bonusFor(rules: ProgramRules, event: BonusEvent): number {
  return rules.bonuses[event];
}
