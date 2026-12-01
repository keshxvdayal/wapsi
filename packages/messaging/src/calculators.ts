/**
 * Calculators for the public site's free tools and the pricing-page total-cost
 * calculator. Pure, so the site and API show the same numbers.
 */

export interface TotalCostInput {
  outlets: number;
  planMonthlyPaisePerOutlet: number;
  marketingMessagesPerMonth: number;
  utilityMessagesPerMonth: number;
  marketingRateMicro: number;
  utilityRateMicro: number;
  /** GST on messages and on subscription, bps */
  taxBps: number;
}

export interface TotalCost {
  subscriptionPaise: number;
  messagesPaise: number;
  taxPaise: number;
  totalPaise: number;
  /** Share of the total that is messages, bps. Usually the big number. */
  messageShareBps: number;
}

export function totalMonthlyCost(i: TotalCostInput): TotalCost {
  const subscriptionPaise = i.outlets * i.planMonthlyPaisePerOutlet;
  const msgMicro = i.marketingMessagesPerMonth * i.marketingRateMicro + i.utilityMessagesPerMonth * i.utilityRateMicro;
  const messagesPaise = Math.round(msgMicro / 10000);
  const taxPaise = Math.round(((subscriptionPaise + messagesPaise) * i.taxBps) / 10000);
  const totalPaise = subscriptionPaise + messagesPaise + taxPaise;
  return {
    subscriptionPaise,
    messagesPaise,
    taxPaise,
    totalPaise,
    messageShareBps: totalPaise > 0 ? Math.round((messagesPaise * (10000 + i.taxBps)) / totalPaise) : 0,
  };
}

export interface AggregatorInput {
  orderValuePaise: number;
  /** Commission, bps of order value */
  commissionBps: number;
  /** Fixed per-order fees (platform/payment/packaging recovery), paise */
  fixedFeesPaise: number;
  /** Discounts funded by the restaurant, bps of order value */
  restaurantFundedDiscountBps: number;
  /** GST charged on commission + fees, bps */
  taxOnFeesBps: number;
  ordersPerMonth: number;
}

export interface AggregatorResult {
  deductionsPerOrderPaise: number;
  effectiveDeductionBps: number;
  netPerOrderPaise: number;
  monthlyDeductionsPaise: number;
}

export function aggregatorTrueCost(i: AggregatorInput): AggregatorResult {
  const commission = Math.round((i.orderValuePaise * i.commissionBps) / 10000);
  const discount = Math.round((i.orderValuePaise * i.restaurantFundedDiscountBps) / 10000);
  const tax = Math.round(((commission + i.fixedFeesPaise) * i.taxOnFeesBps) / 10000);
  const deductionsPerOrderPaise = commission + i.fixedFeesPaise + discount + tax;
  return {
    deductionsPerOrderPaise,
    effectiveDeductionBps: i.orderValuePaise > 0 ? Math.round((deductionsPerOrderPaise * 10000) / i.orderValuePaise) : 0,
    netPerOrderPaise: i.orderValuePaise - deductionsPerOrderPaise,
    monthlyDeductionsPaise: deductionsPerOrderPaise * i.ordersPerMonth,
  };
}

export interface CampaignRoiInput {
  audience: number;
  rateMicro: number;
  taxBps: number;
  /** Assumed extra visit rate caused by the message (bps). The tool labels this as the user's assumption. */
  assumedLiftBps: number;
  averageBillPaise: number;
}

export function campaignRoiScenario(i: CampaignRoiInput) {
  const costMicro = i.audience * i.rateMicro;
  const costPaise = Math.round((costMicro * (10000 + i.taxBps)) / 10000 / 10000);
  const extraVisits = (i.audience * i.assumedLiftBps) / 10000;
  const extraRevenuePaise = Math.round(extraVisits * i.averageBillPaise);
  const breakEvenLiftBps = i.averageBillPaise > 0 && i.audience > 0 ? Math.ceil((costPaise * 10000) / (i.audience * i.averageBillPaise)) : null;
  return { costPaise, extraVisits: Math.round(extraVisits * 10) / 10, extraRevenuePaise, breakEvenLiftBps };
}
