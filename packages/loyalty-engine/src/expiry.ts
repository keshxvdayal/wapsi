import type { ProgramRules } from "./rules.js";
import { DAY_MS, istMonthEnd } from "./time.js";

/** When a unit lot earned at `earnedAt` expires under these rules; null = never (or balance-level rolling expiry). */
export function lotExpiry(rules: Pick<ProgramRules, "expiry">, earnedAt: Date): Date | null {
  const e = rules.expiry;
  switch (e.mode) {
    case "none":
    case "rolling_days":
      return null;
    case "fixed_days":
      return new Date(earnedAt.getTime() + (e.days ?? 0) * DAY_MS);
    case "month_end":
      return istMonthEnd(earnedAt, e.months ?? 0);
  }
}

export interface Lot {
  units: number;
  expiresAt: Date | null;
}

export interface ExpiryInput {
  lots: Lot[];
  /** Units consumed by redemptions / reversals (not expiries), all time */
  consumedUnits: number;
  /** Units already expired, all time */
  expiredUnits: number;
  balance: number;
  lastActivityAt: Date | null;
  now: Date;
}

/**
 * Units that should expire now. Consumption is applied FIFO to the soonest-expiring
 * lots first (most guest-friendly order). Result is always within [0, balance], so an
 * expiry posting can never drive a guest negative, and re-running is idempotent
 * because already-expired units are subtracted.
 */
export function unitsToExpire(rules: Pick<ProgramRules, "expiry">, input: ExpiryInput): number {
  if (input.balance <= 0) return 0;
  if (rules.expiry.mode === "none") return 0;
  if (rules.expiry.mode === "rolling_days") {
    if (!input.lastActivityAt) return 0;
    const deadline = input.lastActivityAt.getTime() + (rules.expiry.days ?? 0) * DAY_MS;
    return input.now.getTime() >= deadline ? input.balance : 0;
  }
  const sorted = [...input.lots].sort((a, b) => {
    const ax = a.expiresAt?.getTime() ?? Number.POSITIVE_INFINITY;
    const bx = b.expiresAt?.getTime() ?? Number.POSITIVE_INFINITY;
    return ax - bx;
  });
  let toConsume = input.consumedUnits;
  let dueTotal = 0;
  for (const lot of sorted) {
    const used = Math.min(lot.units, toConsume);
    toConsume -= used;
    const remaining = lot.units - used;
    if (remaining > 0 && lot.expiresAt && lot.expiresAt.getTime() <= input.now.getTime()) dueTotal += remaining;
  }
  const net = dueTotal - input.expiredUnits;
  return Math.max(0, Math.min(net, input.balance));
}

/** Units expiring within `withinDays` (for "expiring soon" reminders and the liability view). */
export function unitsExpiringSoon(input: Omit<ExpiryInput, "lastActivityAt">, withinDays: number): number {
  const horizon = input.now.getTime() + withinDays * DAY_MS;
  const sorted = [...input.lots].sort(
    (a, b) => (a.expiresAt?.getTime() ?? Infinity) - (b.expiresAt?.getTime() ?? Infinity),
  );
  let toConsume = input.consumedUnits + input.expiredUnits;
  let soon = 0;
  for (const lot of sorted) {
    const used = Math.min(lot.units, toConsume);
    toConsume -= used;
    const remaining = lot.units - used;
    const t = lot.expiresAt?.getTime();
    if (remaining > 0 && t !== undefined && t > input.now.getTime() && t <= horizon) soon += remaining;
  }
  return Math.min(soon, input.balance);
}
