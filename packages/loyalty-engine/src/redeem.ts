import type { ProgramRules } from "./rules.js";
import { istParts } from "./time.js";

export type RedemptionRefusal =
  | "below_minimum"
  | "insufficient_balance"
  | "exceeds_bill_cap"
  | "outlet_not_allowed"
  | "outside_window"
  | "invalid_amount";

export interface RedemptionRequest {
  balanceUnits: number;
  billTotalPaise: number;
  /** For stamp cards this is ignored: one reward consumes stampsRequired. */
  requestedUnits: number;
  outletId: string;
  at: Date;
}

export type RedemptionDecision =
  | { ok: true; units: number; valuePaise: number; rewardName: string | null }
  | { ok: false; reason: RedemptionRefusal; maxUnits: number };

/** Largest number of units usable on this bill, ignoring balance. */
export function maxUnitsForBill(rules: ProgramRules, billTotalPaise: number): number {
  const capPaise = Math.floor((billTotalPaise * rules.redemption.maxBillPercentBps) / 10000);
  return Math.floor(capPaise / rules.redemption.unitValuePaise);
}

export function checkRedemption(rules: ProgramRules, req: RedemptionRequest): RedemptionDecision {
  const r = rules.redemption;
  const maxUnits = Math.min(req.balanceUnits, maxUnitsForBill(rules, req.billTotalPaise));
  const refuse = (reason: RedemptionRefusal): RedemptionDecision => ({ ok: false, reason, maxUnits: Math.max(0, maxUnits) });

  if (r.outletIds !== null && !r.outletIds.includes(req.outletId)) return refuse("outlet_not_allowed");
  if (r.windows.length > 0) {
    const { day, minute } = istParts(req.at);
    const inside = r.windows.some((w) => w.days.includes(day) && minute >= w.startMinute && minute < w.endMinute);
    if (!inside) return refuse("outside_window");
  }

  if (rules.kind === "stamp_card") {
    const sr = r.stampReward!;
    if (req.balanceUnits < sr.stampsRequired) return refuse("insufficient_balance");
    return { ok: true, units: sr.stampsRequired, valuePaise: sr.rewardValuePaise, rewardName: sr.rewardName };
  }

  if (!Number.isSafeInteger(req.requestedUnits) || req.requestedUnits <= 0) return refuse("invalid_amount");
  if (req.requestedUnits < r.minUnits) return refuse("below_minimum");
  if (req.requestedUnits > req.balanceUnits) return refuse("insufficient_balance");
  if (req.requestedUnits > maxUnitsForBill(rules, req.billTotalPaise)) return refuse("exceeds_bill_cap");
  return { ok: true, units: req.requestedUnits, valuePaise: req.requestedUnits * r.unitValuePaise, rewardName: null };
}
