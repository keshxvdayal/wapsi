import { computeEarn, type BillInput } from "./earn.js";
import { formatINR } from "./money.js";
import type { ProgramRules } from "./rules.js";
import { unitKind } from "./rules.js";
import type { TierStanding } from "./tiers.js";

export interface SimulationInput {
  billPaise: number;
  balanceBefore?: number;
  standing?: TierStanding;
  guestName?: string;
  restaurantName?: string;
}

export interface SimulationResult {
  earned: number;
  balanceAfter: number;
  /** Visits of the same bill size until the guest can claim a reward; 0 = can redeem now; null = never at this bill size */
  visitsToNextReward: number | null;
  rewardValuePaise: number;
  /** Projected reward cost as a share of spend, in bps */
  effectiveRewardRateBps: number;
  costWarning: boolean;
  headline: string;
  whatsappPreview: string;
  walletPreview: { balanceLabel: string; progressPct: number; nextRewardLabel: string };
}

function unitLabel(rules: ProgramRules, n: number): string {
  const k = unitKind(rules);
  if (k === "paise") return formatINR(n);
  if (k === "stamps") return `${n} stamp${n === 1 ? "" : "s"}`;
  return `${n} point${n === 1 ? "" : "s"}`;
}

/** Reward cost as share of spend for a typical bill (bps). */
export function effectiveRewardRateBps(rules: ProgramRules, typicalBillPaise: number): number {
  if (typicalBillPaise <= 0) return 0;
  const uv = rules.redemption.unitValuePaise;
  switch (rules.kind) {
    case "points_on_spend":
      return Math.round(((rules.earn.points ?? 0) * uv * 10000) / (rules.earn.blockPaise ?? 1));
    case "cashback":
      return rules.earn.cashbackBps ?? 0;
    case "points_per_visit":
      return Math.round(((rules.earn.pointsPerVisit ?? 0) * uv * 10000) / typicalBillPaise);
    case "stamp_card": {
      const sr = rules.redemption.stampReward;
      if (!sr) return 0;
      const visits = Math.ceil(sr.stampsRequired / (rules.earn.stampsPerVisit ?? 1));
      return Math.round((sr.rewardValuePaise * 10000) / (visits * typicalBillPaise));
    }
  }
}

function threshold(rules: ProgramRules): number {
  return rules.kind === "stamp_card" ? rules.redemption.stampReward!.stampsRequired : Math.max(1, rules.redemption.minUnits);
}

/** "₹800 bill earns 80 points; next reward in 3 visits." plus guest-facing previews. */
export function simulate(rules: ProgramRules, input: SimulationInput): SimulationResult {
  const bill: BillInput = { totalPaise: input.billPaise };
  const earn = computeEarn(rules, bill, input.standing);
  const before = input.balanceBefore ?? 0;
  const after = before + earn.units;
  const need = threshold(rules);
  let visits: number | null;
  if (after >= need) visits = 0;
  else if (earn.units <= 0) visits = null;
  else visits = Math.ceil((need - after) / earn.units);

  const rewardValuePaise =
    rules.kind === "stamp_card" ? rules.redemption.stampReward!.rewardValuePaise : need * rules.redemption.unitValuePaise;
  const rate = effectiveRewardRateBps(rules, input.billPaise);
  const rewardName = rules.kind === "stamp_card" ? rules.redemption.stampReward!.rewardName : `${formatINR(rewardValuePaise)} off`;

  const nextText =
    visits === 0 ? "a reward is ready now" : visits === null ? "this bill is below the minimum to earn" : `next reward in ${visits} visit${visits === 1 ? "" : "s"}`;
  const headline = `${formatINR(input.billPaise)} bill earns ${unitLabel(rules, earn.units)}; ${nextText}.`;

  const who = input.guestName ?? "there";
  const where = input.restaurantName ?? "us";
  const whatsappPreview =
    earn.units > 0
      ? `Hi ${who}, thanks for visiting ${where}! You earned ${unitLabel(rules, earn.units)}. Balance: ${unitLabel(rules, after)}. ${
          visits === 0 ? `You can claim ${rewardName} on your next visit.` : visits ? `${visits} more visit${visits === 1 ? "" : "s"} to ${rewardName}.` : ""
        } Reply STOP to opt out.`
      : `Hi ${who}, thanks for visiting ${where}! Bills above ${formatINR(rules.earn.minBillPaise)} earn rewards. Reply STOP to opt out.`;

  return {
    earned: earn.units,
    balanceAfter: after,
    visitsToNextReward: visits,
    rewardValuePaise,
    effectiveRewardRateBps: rate,
    costWarning: rate > rules.costWarningBps,
    headline,
    whatsappPreview: whatsappPreview.replace(/\s+/g, " ").trim(),
    walletPreview: {
      balanceLabel: unitLabel(rules, after),
      progressPct: Math.min(100, Math.round((after / need) * 100)),
      nextRewardLabel: rewardName,
    },
  };
}
