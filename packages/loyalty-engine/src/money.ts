export type RoundingMode = "floor" | "round" | "ceil";

/**
 * Integer division with an explicit rounding mode, done in BigInt so that
 * large intermediate products (amount × rate × multiplier) never lose precision.
 * "round" is half-up for non-negative values (the only case we use).
 */
export function divRound(numerator: bigint, denominator: bigint, mode: RoundingMode): bigint {
  if (denominator <= 0n) throw new RangeError("denominator must be positive");
  if (numerator < 0n) throw new RangeError("numerator must be non-negative");
  const q = numerator / denominator;
  const r = numerator % denominator;
  if (r === 0n) return q;
  switch (mode) {
    case "floor":
      return q;
    case "ceil":
      return q + 1n;
    case "round":
      return r * 2n >= denominator ? q + 1n : q;
  }
}

export function toSafeNumber(v: bigint): number {
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError("value exceeds safe integer range");
  return Number(v);
}

export function assertPaise(v: number, label = "amount"): void {
  if (!Number.isSafeInteger(v) || v < 0) throw new RangeError(`${label} must be a non-negative integer number of paise`);
}

/** ₹1,23,456.78 style (Indian digit grouping). Drops ".00" when whole. */
export function formatINR(paise: number, opts: { keepZeroDecimals?: boolean } = {}): string {
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const p = abs % 100;
  const s = rupees.toString();
  let grouped: string;
  if (s.length <= 3) grouped = s;
  else {
    const last3 = s.slice(-3);
    const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
    grouped = `${rest},${last3}`;
  }
  const dec = p === 0 && !opts.keepZeroDecimals ? "" : `.${p.toString().padStart(2, "0")}`;
  return `${negative ? "-" : ""}₹${grouped}${dec}`;
}
