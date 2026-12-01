/** IST is UTC+05:30 with no DST, so a fixed offset is exact. */
export const IST_OFFSET_MINUTES = 330;

export function istParts(at: Date): { day: number; minute: number; year: number; month: number; date: number } {
  const shifted = new Date(at.getTime() + IST_OFFSET_MINUTES * 60_000);
  return {
    day: shifted.getUTCDay(),
    minute: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    date: shifted.getUTCDate(),
  };
}

/** Last instant (exclusive boundary) of the IST calendar month `monthsAhead` after `at`'s month, as UTC Date. */
export function istMonthEnd(at: Date, monthsAhead: number): Date {
  const { year, month } = istParts(at);
  // First instant of the following month in IST, expressed in UTC.
  const startNextIst = Date.UTC(year, month + monthsAhead + 1, 1, 0, 0, 0);
  return new Date(startNextIst - IST_OFFSET_MINUTES * 60_000);
}

export const DAY_MS = 86_400_000;
