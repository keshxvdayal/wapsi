export interface LiabilityInput {
  outstandingUnits: number;
  unitValuePaise: number;
  issuedUnits: number;
  redeemedUnits: number;
  expiringSoonUnits: number;
  /** Total bill revenue in the same period as redeemedUnits (paise) */
  revenuePaise: number;
  /** Owner-set threshold (bps of revenue) */
  costWarningBps: number;
}

export interface LiabilitySummary {
  outstandingValuePaise: number;
  expiringSoonValuePaise: number;
  /** Share of issued units that were redeemed (bps) */
  redemptionRateBps: number;
  /** Redeemed value as a share of revenue (bps) */
  rewardCostBps: number;
  warning: boolean;
  explanation: string;
}

export function summariseLiability(i: LiabilityInput): LiabilitySummary {
  const outstandingValuePaise = i.outstandingUnits * i.unitValuePaise;
  const expiringSoonValuePaise = i.expiringSoonUnits * i.unitValuePaise;
  const redemptionRateBps = i.issuedUnits > 0 ? Math.round((i.redeemedUnits * 10000) / i.issuedUnits) : 0;
  const rewardCostBps = i.revenuePaise > 0 ? Math.round((i.redeemedUnits * i.unitValuePaise * 10000) / i.revenuePaise) : 0;
  const warning = rewardCostBps > i.costWarningBps;
  const pct = (bps: number) => `${(bps / 100).toFixed(1)}%`;
  const explanation = warning
    ? `Rewards cost ${pct(rewardCostBps)} of revenue, above your ${pct(i.costWarningBps)} limit. Consider a lower earn rate or a higher minimum bill.`
    : `Rewards cost ${pct(rewardCostBps)} of revenue, within your ${pct(i.costWarningBps)} limit.`;
  return { outstandingValuePaise, expiringSoonValuePaise, redemptionRateBps, rewardCostBps, warning, explanation };
}
