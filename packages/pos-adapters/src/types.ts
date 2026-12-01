export type BillStatus = "paid" | "refunded" | "cancelled";
export type BillChannel = "dine_in" | "takeaway" | "delivery" | "aggregator" | "unknown";

export interface NormalizedItem {
  name: string;
  category: string | null;
  quantity: number;
  amountPaise: number;
  discounted: boolean;
}

/** One POS-agnostic bill. Every adapter produces this; ingestion only understands this. */
export interface NormalizedBill {
  externalId: string;
  /** POS's outlet identifier, matched to our outlet via the integration config */
  outletRef: string | null;
  billedAt: Date;
  status: BillStatus;
  channel: BillChannel;
  totalPaise: number;
  taxPaise: number;
  deliveryPaise: number;
  serviceChargePaise: number;
  discountPaise: number;
  guest: { phone: string | null; name: string | null; email: string | null };
  items: NormalizedItem[];
}

export interface ParseIssue {
  index: number;
  message: string;
}

export interface ParseResult {
  bills: NormalizedBill[];
  issues: ParseIssue[];
}

export interface PosAdapter {
  readonly source: string;
  /** True when this adapter's mapping is unverified against official docs. */
  readonly provisional: boolean;
  parse(payload: unknown): ParseResult;
}

export class AdapterError extends Error {}

/** "123.45" / 123.45 / "₹1,234" → paise. Strings are parsed digit-by-digit (no float maths). */
export function rupeesToPaise(v: unknown): number {
  if (typeof v === "number") {
    if (!Number.isFinite(v) || v < 0) throw new AdapterError(`invalid amount ${v}`);
    return Math.round(v * 100);
  }
  if (typeof v !== "string") throw new AdapterError(`invalid amount ${String(v)}`);
  const s = v.replace(/[₹,\s]/g, "").replace(/^Rs\.?/i, "");
  const m = /^(\d+)(?:\.(\d{1,2})\d*)?$/.exec(s);
  if (!m) throw new AdapterError(`invalid amount "${v}"`);
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}
