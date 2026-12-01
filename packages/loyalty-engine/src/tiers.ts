import type { ProgramRules } from "./rules.js";

export interface TierStanding {
  /** Eligible spend in the rolling window (paise) */
  rollingSpendPaise: number;
  rollingVisits: number;
}

/** Highest tier whose spend OR visit threshold is met. Base (no tier) is 1×. */
export function resolveTier(
  rules: Pick<ProgramRules, "tiers">,
  standing?: TierStanding,
): { name: string | null; multiplierBps: number } {
  if (!standing || rules.tiers.length === 0) return { name: null, multiplierBps: 10000 };
  let best: { name: string | null; multiplierBps: number } = { name: null, multiplierBps: 10000 };
  for (const t of rules.tiers) {
    const bySpend = t.thresholdPaise !== undefined && standing.rollingSpendPaise >= t.thresholdPaise;
    const byVisits = t.thresholdVisits !== undefined && standing.rollingVisits >= t.thresholdVisits;
    if ((bySpend || byVisits) && t.multiplierBps >= best.multiplierBps) best = { name: t.name, multiplierBps: t.multiplierBps };
  }
  return best;
}
