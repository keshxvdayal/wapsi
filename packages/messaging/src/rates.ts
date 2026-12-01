/**
 * WhatsApp cost engine. Rates are DATA (rate_cards table), versioned by effective date,
 * never constants in code (ADR-004). Units: micro-INR (ADR-005).
 */

export type MessageCategory = "marketing" | "utility" | "authentication" | "service";

export interface RateCard {
  id: string;
  country: string; // ISO-3166 alpha-2, e.g. "IN"
  category: MessageCategory;
  /** Price per delivered/billable message before tax, micro-INR */
  rateMicro: number;
  /** Tax on top of the rate, basis points (GST 18% = 1800) */
  taxBps: number;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  source: string;
}

export class RateNotFoundError extends Error {
  constructor(country: string, category: MessageCategory, at: Date) {
    super(`No rate card for ${country}/${category} at ${at.toISOString()}. Refusing to estimate: messages are never assumed free.`);
  }
}

/** The card in force at `at`. When periods overlap, the latest effectiveFrom wins. */
export function pickRate(cards: RateCard[], country: string, category: MessageCategory, at: Date): RateCard {
  const t = at.getTime();
  const match = cards
    .filter((c) => c.country === country && c.category === category && c.effectiveFrom.getTime() <= t && (c.effectiveTo === null || c.effectiveTo.getTime() > t))
    .sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime())[0];
  if (!match) throw new RateNotFoundError(country, category, at);
  return match;
}

export interface CostEstimate {
  messages: number;
  rateMicro: number;
  baseMicro: number;
  taxMicro: number;
  totalMicro: number;
  rateCardId: string;
}

export function estimateCost(card: RateCard, messages: number): CostEstimate {
  if (!Number.isSafeInteger(messages) || messages < 0) throw new RangeError("messages must be a non-negative integer");
  const baseMicro = card.rateMicro * messages;
  const taxMicro = Math.round((baseMicro * card.taxBps) / 10000);
  return { messages, rateMicro: card.rateMicro, baseMicro, taxMicro, totalMicro: baseMicro + taxMicro, rateCardId: card.id };
}

/** Cost of ONE message including tax (used for per-send budget reservation). */
export function unitCostMicro(card: RateCard): number {
  return card.rateMicro + Math.round((card.rateMicro * card.taxBps) / 10000);
}

/** micro-INR → paise, half-to-even, the only place this conversion happens. */
export function microToPaise(micro: number): number {
  const q = Math.trunc(micro / 10000);
  const r = micro - q * 10000;
  if (Math.abs(r) * 2 < 10000) return q;
  if (Math.abs(r) * 2 > 10000) return q + Math.sign(r);
  return q % 2 === 0 ? q : q + Math.sign(r);
}

export function formatMicroINR(micro: number): string {
  const rupees = micro / 1_000_000;
  return `₹${rupees.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: rupees < 10 ? 4 : 2 })}`;
}

export function rupeesToMicro(rupees: string): number {
  if (!/^\d+(\.\d{1,6})?$/.test(rupees)) throw new RangeError("invalid rupee amount");
  const [i, f = ""] = rupees.split(".");
  return Number(i) * 1_000_000 + Number(f.padEnd(6, "0"));
}
