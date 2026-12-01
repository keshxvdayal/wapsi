/**
 * Holdout-based lift. Attributed revenue (what messaged guests spent) and incremental
 * revenue (what they spent *because of* the message) are always reported separately.
 */

export interface GroupOutcome {
  /** Guests in the group */
  n: number;
  /** Guests who visited within the attribution window */
  converted: number;
  /** Revenue from those guests within the window, paise */
  revenuePaise: number;
}

export type Confidence = "likely_real" | "possible" | "too_early" | "no_control";

export interface LiftReport {
  treatedRateBps: number;
  controlRateBps: number | null;
  /** Percentage-point difference in visit rate, bps */
  liftBps: number | null;
  /** Revenue from treated guests in the window. Not impact. */
  attributedRevenuePaise: number;
  /** (treated revenue per guest − control revenue per guest) × treated guests. Can be negative. */
  incrementalRevenuePaise: number | null;
  incrementalVisits: number | null;
  zScore: number | null;
  confidence: Confidence;
  costPaise: number;
  /** Incremental revenue per rupee spent; null without a control */
  incrementalRoi: number | null;
  explanation: string;
}

export function computeLift(treated: GroupOutcome, control: GroupOutcome | null, costPaise: number): LiftReport {
  const rate = (g: GroupOutcome) => (g.n > 0 ? g.converted / g.n : 0);
  const treatedRateBps = Math.round(rate(treated) * 10000);
  const attributedRevenuePaise = treated.revenuePaise;

  if (!control || control.n === 0) {
    return {
      treatedRateBps,
      controlRateBps: null,
      liftBps: null,
      attributedRevenuePaise,
      incrementalRevenuePaise: null,
      incrementalVisits: null,
      zScore: null,
      confidence: "no_control",
      costPaise,
      incrementalRoi: null,
      explanation: `${pct(treatedRateBps)} of messaged guests came back. Without a holdout group we can't tell how many would have come anyway.`,
    };
  }

  const pT = rate(treated);
  const pC = rate(control);
  const liftBps = Math.round((pT - pC) * 10000);
  const perGuestT = treated.n > 0 ? treated.revenuePaise / treated.n : 0;
  const perGuestC = control.revenuePaise / control.n;
  const incrementalRevenuePaise = Math.round((perGuestT - perGuestC) * treated.n);
  const incrementalVisits = Math.round((pT - pC) * treated.n);

  // Two-proportion z-test with pooled variance
  const pooled = (treated.converted + control.converted) / (treated.n + control.n);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / Math.max(1, treated.n) + 1 / control.n));
  const zScore = se > 0 ? (pT - pC) / se : 0;

  let confidence: Confidence;
  if (control.n < 30 || treated.n < 30) confidence = "too_early";
  else if (Math.abs(zScore) >= 1.96) confidence = "likely_real";
  else if (Math.abs(zScore) >= 1.0) confidence = "possible";
  else confidence = "too_early";

  const roi = costPaise > 0 ? incrementalRevenuePaise / costPaise : null;
  const rupees = (p: number) => `₹${Math.round(p / 100).toLocaleString("en-IN")}`;
  const confText: Record<Confidence, string> = {
    likely_real: "This difference is very unlikely to be chance.",
    possible: "This could be a real effect, but it could still be chance. Give it more time or a bigger audience.",
    too_early: "Too early to tell: the groups are small or the difference is within normal variation.",
    no_control: "",
  };
  const explanation =
    `${pct(treatedRateBps)} of messaged guests came back vs ${pct(Math.round(pC * 10000))} of guests we deliberately did not message. ` +
    `That is ${visitsPhrase(incrementalVisits)} and ${incrementalRevenuePaise >= 0 ? `${rupees(incrementalRevenuePaise)} in extra revenue` : `${rupees(-incrementalRevenuePaise)} less revenue`} for ${rupees(costPaise)} spent. ` +
    confText[confidence];

  return {
    treatedRateBps,
    controlRateBps: Math.round(pC * 10000),
    liftBps,
    attributedRevenuePaise,
    incrementalRevenuePaise,
    incrementalVisits,
    zScore: Math.round(zScore * 100) / 100,
    confidence,
    costPaise,
    incrementalRoi: roi === null ? null : Math.round(roi * 100) / 100,
    explanation,
  };
}

function visitsPhrase(n: number): string {
  const a = Math.abs(n);
  const unit = `visit${a === 1 ? "" : "s"}`;
  return n >= 0 ? `about ${a} extra ${unit}` : `about ${a} fewer ${unit}`;
}

const pct = (bps: number) => `${(bps / 100).toFixed(1)}%`;
