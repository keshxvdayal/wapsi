import { toE164 } from "@wapsi/config";
import { AdapterError, rupeesToPaise, type NormalizedBill, type ParseResult } from "./types.js";

/** RFC 4180 CSV parser: quoted fields, escaped quotes, CRLF/LF, embedded newlines. Strips a UTF-8 BOM. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
      continue;
    }
    if (c === '"') inQuotes = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0]!.trim() === ""));
}

/** Which CSV header holds which field. Built in the import wizard; `suggestMapping` pre-fills it. */
export interface CsvMapping {
  phone: string;
  amount: string;
  billedAt?: string;
  externalId?: string;
  name?: string;
  tax?: string;
  birthday?: string;
}

const GUESSES: Record<keyof CsvMapping, RegExp> = {
  phone: /^(phone|mobile|contact|customer.?phone|mobile.?no|phone.?number)$/i,
  amount: /^(amount|total|bill.?amount|grand.?total|net.?amount|bill.?total)$/i,
  billedAt: /^(date|bill.?date|created.?on|order.?date|billed.?at|time)$/i,
  externalId: /^(bill.?no|bill.?id|invoice.?no|order.?id|bill.?number|invoice)$/i,
  name: /^(name|customer.?name|guest.?name|customer)$/i,
  tax: /^(tax|gst|tax.?amount|total.?tax)$/i,
  birthday: /^(birthday|dob|date.?of.?birth)$/i,
};

export function suggestMapping(headers: string[]): Partial<CsvMapping> {
  const out: Partial<CsvMapping> = {};
  for (const key of Object.keys(GUESSES) as (keyof CsvMapping)[]) {
    const h = headers.find((x) => GUESSES[key].test(x.trim()));
    if (h) out[key] = h;
  }
  return out;
}

/** Accepts ISO 8601, "YYYY-MM-DD[ HH:mm[:ss]]" and Indian "DD/MM/YYYY[ HH:mm]" (dashes or slashes). Local times are IST. */
export function parseIndianDate(s: string): Date {
  const t = s.trim();
  if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/.test(t)) {
    const d = new Date(t);
    if (!Number.isNaN(d.getTime())) return d;
  }
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(t);
  let y: number, mo: number, d: number, h = 0, mi = 0, se = 0;
  if (m) {
    [y, mo, d] = [+m[1]!, +m[2]!, +m[3]!];
    if (m[4]) [h, mi, se] = [+m[4], +m[5]!, +(m[6] ?? 0)];
  } else {
    m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?$/i.exec(t);
    if (!m) throw new AdapterError(`unrecognised date "${s}"`);
    [d, mo, y] = [+m[1]!, +m[2]!, +m[3]!];
    if (m[4]) {
      [h, mi, se] = [+m[4], +m[5]!, +(m[6] ?? 0)];
      const ap = m[7]?.toLowerCase();
      if (ap === "pm" && h < 12) h += 12;
      if (ap === "am" && h === 12) h = 0;
    }
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) throw new AdapterError(`invalid date "${s}"`);
  return new Date(Date.UTC(y, mo - 1, d, h, mi, se) - 330 * 60_000);
}

export interface CsvRowExtras {
  birthday: string | null; // "MM-DD"
}

export function mapCsv(
  text: string,
  mapping: CsvMapping,
  opts: { now?: Date; maxRows?: number } = {},
): ParseResult & { extras: CsvRowExtras[]; headers: string[] } {
  const rows = parseCsv(text);
  const headers = (rows.shift() ?? []).map((h) => h.trim());
  const col = (name?: string) => (name ? headers.indexOf(name) : -1);
  const idx = {
    phone: col(mapping.phone),
    amount: col(mapping.amount),
    billedAt: col(mapping.billedAt),
    externalId: col(mapping.externalId),
    name: col(mapping.name),
    tax: col(mapping.tax),
    birthday: col(mapping.birthday),
  };
  const bills: NormalizedBill[] = [];
  const extras: CsvRowExtras[] = [];
  const issues: ParseResult["issues"] = [];
  if (idx.phone < 0 || idx.amount < 0) {
    issues.push({ index: -1, message: "Choose which columns hold the phone number and the bill amount" });
    return { bills, issues, extras, headers };
  }
  const max = opts.maxRows ?? 50_000;
  if (rows.length > max) issues.push({ index: -1, message: `Only the first ${max} rows were read` });
  rows.slice(0, max).forEach((r, i) => {
    const line = i + 2; // human row number including header
    const get = (k: number) => (k >= 0 ? (r[k] ?? "").trim() : "");
    try {
      const phone = toE164(get(idx.phone));
      if (!phone) throw new AdapterError(`"${get(idx.phone)}" is not a valid phone number`);
      const totalPaise = rupeesToPaise(get(idx.amount));
      const billedAt = idx.billedAt >= 0 && get(idx.billedAt) ? parseIndianDate(get(idx.billedAt)) : (opts.now ?? new Date());
      const externalId = get(idx.externalId) || `csv:${phone}:${billedAt.toISOString()}:${totalPaise}`;
      let birthday: string | null = null;
      if (get(idx.birthday)) {
        const b = parseIndianDate(get(idx.birthday));
        const ist = new Date(b.getTime() + 330 * 60_000);
        birthday = `${String(ist.getUTCMonth() + 1).padStart(2, "0")}-${String(ist.getUTCDate()).padStart(2, "0")}`;
      }
      bills.push({
        externalId,
        outletRef: null,
        billedAt,
        status: "paid",
        channel: "unknown",
        totalPaise,
        taxPaise: get(idx.tax) ? rupeesToPaise(get(idx.tax)) : 0,
        deliveryPaise: 0,
        serviceChargePaise: 0,
        discountPaise: 0,
        guest: { phone, name: get(idx.name) || null, email: null },
        items: [],
      });
      extras.push({ birthday });
    } catch (e) {
      issues.push({ index: line, message: (e as Error).message });
    }
  });
  return { bills, issues, extras, headers };
}
