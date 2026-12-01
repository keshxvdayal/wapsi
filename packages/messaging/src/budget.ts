export interface BudgetState {
  monthlyCapMicro: number;
  spentThisMonthMicro: number;
}

/** How many of `count` messages fit under the cap. Hard stop: never returns more. */
export function affordableMessages(state: BudgetState, unitCostMicro: number, count: number): number {
  if (unitCostMicro <= 0) throw new RangeError("unit cost must be positive");
  const remaining = Math.max(0, state.monthlyCapMicro - state.spentThisMonthMicro);
  return Math.min(count, Math.floor(remaining / unitCostMicro));
}

export function canSpend(state: BudgetState, costMicro: number): boolean {
  return state.spentThisMonthMicro + costMicro <= state.monthlyCapMicro;
}

export type BudgetAlert = "none" | "80_percent" | "reached";

export function budgetAlert(state: BudgetState): BudgetAlert {
  if (state.monthlyCapMicro <= 0) return "reached";
  if (state.spentThisMonthMicro >= state.monthlyCapMicro) return "reached";
  if (state.spentThisMonthMicro * 10 >= state.monthlyCapMicro * 8) return "80_percent";
  return "none";
}

/** Budget month key in IST, e.g. "2026-12". */
export function budgetMonth(at: Date): string {
  const ist = new Date(at.getTime() + 330 * 60_000);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}`;
}
