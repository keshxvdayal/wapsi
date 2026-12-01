import type { ProgramRules } from "./rules.js";

export type TemplateId = "cafe" | "qsr" | "casual_dining" | "fine_dining" | "bar" | "bakery" | "dessert";

export interface ProgramTemplate {
  id: TemplateId;
  name: string;
  description: string;
  rules: ProgramRules;
}

const baseExclusions = { taxes: true, deliveryCharges: true, serviceCharges: true, discountedItems: true, categories: [] as string[] };
const baseBonuses = { signup: 0, firstVisit: 0, birthday: 0, anniversary: 0, profileCompletion: 0, review: 0 };
const baseFraud = { maxBillsPerHour: 5, duplicateWindowSeconds: 120 };

function pointsTemplate(p: {
  points: number;
  blockPaise: number;
  unitValuePaise: number;
  minUnits: number;
  minBillPaise: number;
  maxBillPercentBps: number;
  bonuses: Partial<ProgramRules["bonuses"]>;
  expiryDays: number;
  tiers?: ProgramRules["tiers"];
  excludeCategories?: string[];
}): ProgramRules {
  return {
    schemaVersion: 1,
    kind: "points_on_spend",
    earn: { points: p.points, blockPaise: p.blockPaise, rounding: "floor", minBillPaise: p.minBillPaise },
    exclusions: { ...baseExclusions, categories: p.excludeCategories ?? [] },
    bonuses: { ...baseBonuses, ...p.bonuses },
    tiers: p.tiers ?? [],
    tierWindowDays: 365,
    expiry: { mode: "fixed_days", days: p.expiryDays },
    redemption: {
      unitValuePaise: p.unitValuePaise,
      minUnits: p.minUnits,
      maxBillPercentBps: p.maxBillPercentBps,
      otpRequired: true,
      outletIds: null,
      windows: [],
      stackWithOffers: false,
    },
    fraud: baseFraud,
    costWarningBps: 800,
  };
}

function stampTemplate(p: { stampsRequired: number; rewardName: string; rewardValuePaise: number; minBillPaise: number; expiryDays: number }): ProgramRules {
  return {
    schemaVersion: 1,
    kind: "stamp_card",
    earn: { stampsPerVisit: 1, rounding: "floor", minBillPaise: p.minBillPaise },
    exclusions: baseExclusions,
    bonuses: { ...baseBonuses, signup: 1 },
    tiers: [],
    tierWindowDays: 365,
    expiry: { mode: "rolling_days", days: p.expiryDays },
    redemption: {
      unitValuePaise: 1,
      minUnits: 0,
      maxBillPercentBps: 10000,
      otpRequired: true,
      outletIds: null,
      windows: [],
      stampReward: { stampsRequired: p.stampsRequired, rewardName: p.rewardName, rewardValuePaise: p.rewardValuePaise },
      stackWithOffers: false,
    },
    fraud: baseFraud,
    costWarningBps: 1200,
  };
}

/**
 * Starting points only. Every number is editable in the builder. Reward rates are kept
 * in the 3–8% range common for restaurant programs; the liability view warns above costWarningBps.
 */
export const PROGRAM_TEMPLATES: ProgramTemplate[] = [
  {
    id: "cafe",
    name: "Café: coffee stamp card",
    description: "Buy 6 coffees, get the 7th free. Easy to explain at the counter.",
    rules: stampTemplate({ stampsRequired: 6, rewardName: "Free regular coffee", rewardValuePaise: 18000, minBillPaise: 15000, expiryDays: 90 }),
  },
  {
    id: "qsr",
    name: "Quick service: points on spend",
    description: "10 points per ₹100, 1 point = ₹0.50. Redeem from 100 points.",
    rules: pointsTemplate({ points: 10, blockPaise: 10000, unitValuePaise: 50, minUnits: 100, minBillPaise: 10000, maxBillPercentBps: 5000, bonuses: { signup: 50, birthday: 100 }, expiryDays: 180 }),
  },
  {
    id: "casual_dining",
    name: "Casual dining: points with tiers",
    description: "5 points per ₹100, 1 point = ₹1. Gold guests earn 1.5×.",
    rules: pointsTemplate({
      points: 5,
      blockPaise: 10000,
      unitValuePaise: 100,
      minUnits: 100,
      minBillPaise: 50000,
      maxBillPercentBps: 3000,
      bonuses: { signup: 50, birthday: 200, anniversary: 200, profileCompletion: 25 },
      expiryDays: 365,
      tiers: [{ name: "Gold", thresholdPaise: 2500000, multiplierBps: 15000 }],
      excludeCategories: ["Alcohol"],
    }),
  },
  {
    id: "fine_dining",
    name: "Fine dining: cashback wallet",
    description: "4% back into a wallet, usable on the next visit.",
    rules: {
      ...pointsTemplate({ points: 1, blockPaise: 10000, unitValuePaise: 1, minUnits: 0, minBillPaise: 200000, maxBillPercentBps: 2000, bonuses: { birthday: 50000 }, expiryDays: 365 }),
      kind: "cashback",
      earn: { cashbackBps: 400, rounding: "floor", minBillPaise: 200000 },
      redemption: { unitValuePaise: 1, minUnits: 10000, maxBillPercentBps: 2000, otpRequired: true, outletIds: null, windows: [], stackWithOffers: false },
    },
  },
  {
    id: "bar",
    name: "Bar: weekday visit points",
    description: "50 points per visit; redeem Monday–Thursday, 4–8 pm.",
    rules: {
      ...pointsTemplate({ points: 1, blockPaise: 10000, unitValuePaise: 100, minUnits: 200, minBillPaise: 100000, maxBillPercentBps: 2500, bonuses: { signup: 50 }, expiryDays: 120 }),
      kind: "points_per_visit",
      earn: { pointsPerVisit: 50, rounding: "floor", minBillPaise: 100000 },
      redemption: {
        unitValuePaise: 100,
        minUnits: 200,
        maxBillPercentBps: 2500,
        otpRequired: true,
        outletIds: null,
        windows: [{ days: [1, 2, 3, 4], startMinute: 960, endMinute: 1200 }],
        stackWithOffers: false,
      },
    },
  },
  {
    id: "bakery",
    name: "Bakery: stamp card",
    description: "8 visits, get a pastry free.",
    rules: stampTemplate({ stampsRequired: 8, rewardName: "Free pastry", rewardValuePaise: 15000, minBillPaise: 10000, expiryDays: 120 }),
  },
  {
    id: "dessert",
    name: "Dessert shop: points on spend",
    description: "10 points per ₹100, 1 point = ₹0.50, birthday treat bonus.",
    rules: pointsTemplate({ points: 10, blockPaise: 10000, unitValuePaise: 50, minUnits: 100, minBillPaise: 15000, maxBillPercentBps: 5000, bonuses: { signup: 30, birthday: 150 }, expiryDays: 180 }),
  },
];

export function getTemplate(id: TemplateId): ProgramTemplate {
  const t = PROGRAM_TEMPLATES.find((x) => x.id === id);
  if (!t) throw new Error(`Unknown template ${id}`);
  return structuredClone(t);
}
