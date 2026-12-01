import type { MessageCategory } from "./rates.js";

/**
 * Heuristic pre-check before submitting a template to Meta. Meta makes the final call
 * and can re-categorise; this exists so owners aren't surprised by a marketing price on
 * what they thought was a utility message. It is advisory, never a guarantee.
 */
const PROMO_SIGNALS = [
  /\b\d{1,2}\s?% ?off\b/i,
  /\bdiscount\b/i,
  /\boffer\b/i,
  /\bdeal\b/i,
  /\bfree\b/i,
  /\bsale\b/i,
  /\bcoupon\b/i,
  /\bcode\b/i,
  /\bhurry\b/i,
  /\blimited time\b/i,
  /\bmiss(ed)? you\b/i,
  /\bcome back\b/i,
  /\bnew menu\b/i,
  /\bbook now\b/i,
  /\bhappy birthday\b/i,
  /\bfestival|diwali|holi|eid|christmas|new year\b/i,
  /छूट|ऑफ़र|मुफ़्त/u,
];

const UTILITY_SIGNALS = [/\bbalance\b/i, /\breceipt\b/i, /\bbill\b/i, /\botp\b/i, /\bverification\b/i, /\bexpir(e|ing|y)\b/i, /\bearned\b/i, /\bredeemed\b/i, /\breservation\b/i];

export interface CategoryCheck {
  suggested: MessageCategory;
  promoSignals: string[];
  warning: string | null;
}

export function checkTemplateCategory(body: string, declared: MessageCategory): CategoryCheck {
  const promo = PROMO_SIGNALS.filter((r) => r.test(body)).map((r) => body.match(r)?.[0] ?? "");
  const util = UTILITY_SIGNALS.some((r) => r.test(body));
  const suggested: MessageCategory = promo.length > 0 ? "marketing" : util ? "utility" : declared;
  let warning: string | null = null;
  if (declared === "utility" && promo.length > 0)
    warning = `This reads like a promotion (${promo.slice(0, 3).join(", ")}). Meta will likely price it as marketing. Remove promotional wording or submit it as marketing.`;
  return { suggested, promoSignals: promo, warning };
}

/** Extract {{1}}, {{2}}… placeholders and verify they are sequential from 1. */
export function templateVariables(body: string): { count: number; valid: boolean } {
  const nums = [...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
  const uniq = [...new Set(nums)].sort((a, b) => a - b);
  const valid = uniq.every((n, i) => n === i + 1);
  return { count: uniq.length, valid };
}

export function renderTemplate(body: string, vars: string[]): string {
  return body.replace(/\{\{(\d+)\}\}/g, (_, n) => vars[Number(n) - 1] ?? "");
}
