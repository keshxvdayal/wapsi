/**
 * Pure billing maths. Prices and entitlements come from the `plans` table (ADR-004);
 * nothing here knows what a plan costs.
 */

// ---------- GST ----------

export interface InvoiceLine {
  description: string;
  /** Taxable value in paise */
  amountPaise: number;
  /** Services Accounting Code. Configured, not hardcoded: confirm with a CA. */
  sac: string;
}

export interface GstInput {
  lines: InvoiceLine[];
  /** 2-digit GST state code of supplier (e.g. "29" Karnataka) */
  supplierState: string;
  /** Customer's state code. Derived from GSTIN when present, else billing address. */
  customerState: string;
  gstRateBps: number;
}

export interface GstBreakdown {
  subtotalPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  intraState: boolean;
}

/** Intra-state supply → CGST + SGST (half each); inter-state → IGST. Rounded per invoice, not per line. */
export function computeGst(i: GstInput): GstBreakdown {
  const subtotalPaise = i.lines.reduce((s, l) => {
    if (!Number.isSafeInteger(l.amountPaise) || l.amountPaise < 0) throw new RangeError("line amount must be non-negative paise");
    return s + l.amountPaise;
  }, 0);
  const intraState = i.supplierState === i.customerState;
  const tax = Math.round((subtotalPaise * i.gstRateBps) / 10000);
  let cgst = 0,
    sgst = 0,
    igst = 0;
  if (intraState) {
    cgst = Math.floor(tax / 2);
    sgst = tax - cgst;
  } else igst = tax;
  return { subtotalPaise, cgstPaise: cgst, sgstPaise: sgst, igstPaise: igst, totalPaise: subtotalPaise + tax, intraState };
}

/** GSTIN: 2-digit state + 10-char PAN + entity + 'Z' + checksum. Validates format and checksum. */
export function isValidGstin(gstin: string): boolean {
  const g = gstin.trim().toUpperCase();
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return false;
  const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = chars.indexOf(g[i]!) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(v / 36) + (v % 36);
  }
  const check = chars[(36 - (sum % 36)) % 36];
  return check === g[14];
}

export function stateFromGstin(gstin: string): string {
  return gstin.trim().slice(0, 2);
}

/** Indian financial year label for a date (April–March, IST). */
export function financialYear(at: Date): string {
  const ist = new Date(at.getTime() + 330 * 60_000);
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** Sequential per FY, as GST rules require; max 16 chars. e.g. "WP/2026-27/00042" */
export function invoiceNumber(prefix: string, at: Date, seq: number): string {
  const n = `${prefix}/${financialYear(at)}/${String(seq).padStart(5, "0")}`;
  if (n.length > 16) throw new RangeError("invoice number exceeds 16 characters");
  return n;
}

// ---------- proration ----------

/**
 * Charge (positive) or credit (negative) for switching from `fromPaise` to `toPaise`
 * per period at `changeAt`, for the unused part of the current period. Floor for
 * charges, ceil for credits, so rounding always favours the customer.
 */
export function prorate(fromPaise: number, toPaise: number, periodStart: Date, periodEnd: Date, changeAt: Date): number {
  const total = periodEnd.getTime() - periodStart.getTime();
  if (total <= 0) throw new RangeError("period must have positive length");
  const remaining = Math.min(Math.max(periodEnd.getTime() - changeAt.getTime(), 0), total);
  const diff = toPaise - fromPaise;
  const exact = (diff * remaining) / total;
  return diff >= 0 ? Math.floor(exact) : Math.ceil(exact);
}

/** Annual price for a monthly price under "two months free". The plan row can override it. */
export const annualFromMonthly = (monthlyPaise: number) => monthlyPaise * 10;

// ---------- entitlements ----------

export interface Entitlements {
  maxOutlets: number | null; // null = unlimited
  maxActiveGuests: number | null;
  campaigns: boolean;
  journeys: boolean;
  liftReports: boolean;
  apiAccess: boolean;
  csvImport: boolean;
  /** Always true on every plan; kept explicit so no one can switch it off. */
  dataExport: true;
}

export type EntitlementCheck = { ok: true } | { ok: false; reason: string; upgradeTo: string | null };

export function checkLimit(ent: Entitlements, key: "maxOutlets" | "maxActiveGuests", current: number, upgradeTo: string | null): EntitlementCheck {
  const limit = ent[key];
  if (limit === null || current < limit) return { ok: true };
  const what = key === "maxOutlets" ? "outlets" : "active guests";
  return { ok: false, reason: `Your plan includes ${limit} ${what}. Existing data stays; upgrade to add more.`, upgradeTo };
}

export function checkFeature(ent: Entitlements, key: "campaigns" | "journeys" | "liftReports" | "apiAccess" | "csvImport", upgradeTo: string | null): EntitlementCheck {
  return ent[key] ? { ok: true } : { ok: false, reason: `This feature isn't on your plan.`, upgradeTo };
}

/** Plan rows are stored as JSON; normalise and force dataExport on. */
export function parseEntitlements(raw: Record<string, unknown>): Entitlements {
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    maxOutlets: num(raw.maxOutlets),
    maxActiveGuests: num(raw.maxActiveGuests),
    campaigns: Boolean(raw.campaigns),
    journeys: Boolean(raw.journeys),
    liftReports: Boolean(raw.liftReports),
    apiAccess: Boolean(raw.apiAccess),
    csvImport: Boolean(raw.csvImport),
    dataExport: true,
  };
}
