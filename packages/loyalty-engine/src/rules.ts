import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";

const Int = (opts: { minimum?: number; maximum?: number } = {}) =>
  Type.Integer({ minimum: 0, ...opts });

export const ProgramKind = Type.Union([
  Type.Literal("points_on_spend"),
  Type.Literal("points_per_visit"),
  Type.Literal("stamp_card"),
  Type.Literal("cashback"),
]);
export type ProgramKind = Static<typeof ProgramKind>;

export const RedemptionWindow = Type.Object({
  /** 0 = Sunday … 6 = Saturday, evaluated in IST */
  days: Type.Array(Int({ maximum: 6 }), { minItems: 1, maxItems: 7 }),
  startMinute: Int({ maximum: 1439 }),
  endMinute: Int({ maximum: 1440 }),
});

export const Tier = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 40 }),
  /** Qualify when rolling spend ≥ this (paise) OR rolling visits ≥ thresholdVisits. */
  thresholdPaise: Type.Optional(Int()),
  thresholdVisits: Type.Optional(Int()),
  /** 10000 = 1×, 15000 = 1.5× */
  multiplierBps: Int({ minimum: 10000, maximum: 50000 }),
});

export const ProgramRules = Type.Object(
  {
    schemaVersion: Type.Literal(1),
    kind: ProgramKind,
    earn: Type.Object({
      /** points_on_spend: `points` for every `blockPaise` of eligible spend (10 per ₹100 → 10 / 10000). */
      points: Type.Optional(Int({ maximum: 100000 })),
      blockPaise: Type.Optional(Int({ minimum: 100 })),
      /** points_per_visit */
      pointsPerVisit: Type.Optional(Int({ maximum: 100000 })),
      /** stamp_card */
      stampsPerVisit: Type.Optional(Int({ minimum: 1, maximum: 10 })),
      /** cashback: basis points of eligible spend credited to wallet, in paise (500 = 5%) */
      cashbackBps: Type.Optional(Int({ maximum: 5000 })),
      rounding: Type.Union([Type.Literal("floor"), Type.Literal("round"), Type.Literal("ceil")]),
      minBillPaise: Int(),
      maxPerBill: Type.Optional(Int()),
    }),
    exclusions: Type.Object({
      taxes: Type.Boolean(),
      deliveryCharges: Type.Boolean(),
      serviceCharges: Type.Boolean(),
      discountedItems: Type.Boolean(),
      categories: Type.Array(Type.String({ maxLength: 60 }), { maxItems: 50 }),
    }),
    bonuses: Type.Object({
      signup: Int(),
      firstVisit: Int(),
      birthday: Int(),
      anniversary: Int(),
      profileCompletion: Int(),
      review: Int(),
    }),
    tiers: Type.Array(Tier, { maxItems: 6 }),
    tierWindowDays: Int({ minimum: 30, maximum: 730 }),
    expiry: Type.Object({
      mode: Type.Union([
        Type.Literal("none"),
        Type.Literal("fixed_days"),
        Type.Literal("rolling_days"),
        Type.Literal("month_end"),
      ]),
      /** fixed_days: each earn expires N days later. rolling_days: whole balance expires after N days without a visit. */
      days: Type.Optional(Int({ minimum: 1, maximum: 1095 })),
      /** month_end: expires at the end of the month this many months after the earn month (0 = same month). */
      months: Type.Optional(Int({ maximum: 36 })),
    }),
    redemption: Type.Object({
      /** Value of one unit in paise. For cashback wallets this is 1. */
      unitValuePaise: Int({ minimum: 1 }),
      minUnits: Int(),
      /** Max share of the bill that a redemption may cover (10000 = 100%). */
      maxBillPercentBps: Int({ minimum: 1, maximum: 10000 }),
      otpRequired: Type.Boolean(),
      /** null = every outlet in the brand */
      outletIds: Type.Union([Type.Null(), Type.Array(Type.String())]),
      windows: Type.Array(RedemptionWindow, { maxItems: 14 }),
      stampReward: Type.Optional(
        Type.Object({
          stampsRequired: Int({ minimum: 2, maximum: 50 }),
          rewardName: Type.String({ minLength: 1, maxLength: 80 }),
          rewardValuePaise: Int(),
        }),
      ),
      stackWithOffers: Type.Boolean(),
    }),
    fraud: Type.Object({
      maxBillsPerHour: Int({ minimum: 1, maximum: 100 }),
      duplicateWindowSeconds: Int({ maximum: 3600 }),
    }),
    /** Owner-set warning threshold for projected reward cost as share of revenue (bps). */
    costWarningBps: Int({ maximum: 10000 }),
  },
  { additionalProperties: false },
);
export type ProgramRules = Static<typeof ProgramRules>;

export interface RuleIssue {
  path: string;
  message: string;
}

/** Schema validation plus cross-field checks that JSON schema can't express. */
export function validateRules(input: unknown): { ok: true; rules: ProgramRules } | { ok: false; issues: RuleIssue[] } {
  if (!Value.Check(ProgramRules, input)) {
    const issues = [...Value.Errors(ProgramRules, input)].slice(0, 20).map((e) => ({ path: e.path || "/", message: e.message }));
    return { ok: false, issues };
  }
  const r = input;
  const issues: RuleIssue[] = [];
  const need = (cond: unknown, path: string, message: string) => {
    if (!cond) issues.push({ path, message });
  };
  switch (r.kind) {
    case "points_on_spend":
      need(r.earn.points && r.earn.blockPaise, "/earn", "Points on spend needs points and a spend block");
      break;
    case "points_per_visit":
      need(r.earn.pointsPerVisit, "/earn/pointsPerVisit", "Points per visit must be set");
      break;
    case "stamp_card":
      need(r.earn.stampsPerVisit, "/earn/stampsPerVisit", "Stamps per visit must be set");
      need(r.redemption.stampReward, "/redemption/stampReward", "A stamp card needs a reward");
      break;
    case "cashback":
      need(r.earn.cashbackBps, "/earn/cashbackBps", "Cashback percentage must be set");
      need(r.redemption.unitValuePaise === 1, "/redemption/unitValuePaise", "Cashback wallets are in paise; unit value must be 1");
      break;
  }
  if (r.expiry.mode === "fixed_days" || r.expiry.mode === "rolling_days")
    need(r.expiry.days, "/expiry/days", "Expiry needs a number of days");
  if (r.expiry.mode === "month_end") need(r.expiry.months !== undefined, "/expiry/months", "Month-end expiry needs months");
  r.redemption.windows.forEach((w, i) =>
    need(w.endMinute > w.startMinute, `/redemption/windows/${i}`, "Window must end after it starts"),
  );
  r.tiers.forEach((t, i) =>
    need(t.thresholdPaise !== undefined || t.thresholdVisits !== undefined, `/tiers/${i}`, "Tier needs a spend or visit threshold"),
  );
  return issues.length ? { ok: false, issues } : { ok: true, rules: r };
}

export function unitKind(rules: Pick<ProgramRules, "kind">): "points" | "stamps" | "paise" {
  return rules.kind === "stamp_card" ? "stamps" : rules.kind === "cashback" ? "paise" : "points";
}
