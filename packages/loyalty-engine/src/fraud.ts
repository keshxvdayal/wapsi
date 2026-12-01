import type { ProgramRules } from "./rules.js";

export interface RecentBill {
  totalPaise: number;
  billedAt: Date;
}

export type FraudFlag = "velocity" | "possible_duplicate";

/** Checks a new bill against the guest's recent bills at the same outlet. Flagged bills are held for manager review, not silently dropped. */
export function fraudFlags(rules: Pick<ProgramRules, "fraud">, recent: RecentBill[], incoming: RecentBill): FraudFlag[] {
  const flags: FraudFlag[] = [];
  const t = incoming.billedAt.getTime();
  const lastHour = recent.filter((b) => t - b.billedAt.getTime() < 3_600_000 && t - b.billedAt.getTime() >= 0);
  if (lastHour.length >= rules.fraud.maxBillsPerHour) flags.push("velocity");
  const win = rules.fraud.duplicateWindowSeconds * 1000;
  if (win > 0 && recent.some((b) => b.totalPaise === incoming.totalPaise && Math.abs(t - b.billedAt.getTime()) <= win))
    flags.push("possible_duplicate");
  return flags;
}
