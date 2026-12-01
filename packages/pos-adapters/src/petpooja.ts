import { toE164 } from "@wapsi/config";
import { AdapterError, rupeesToPaise, type NormalizedBill, type ParseResult, type PosAdapter } from "./types.js";

/**
 * PROVISIONAL Petpooja adapter. See ADR-010 / ASSUMPTIONS A10.
 *
 * We do not have Petpooja's partner documentation. The field names below are an
 * ASSUMED payload shape so the ingestion pipeline, idempotency and tests can be built
 * end to end. Before enabling for any customer: replace FIELD_MAP and `toBill` using
 * the official partner/marketplace docs, add fixture payloads from their sandbox, and
 * flip `provisional` to false. Never scrape the Petpooja UI.
 */
const FIELD_MAP = {
  orders: "orders",
  orderId: "order_id",
  restaurantId: "restaurant_id",
  createdOn: "created_on", // "YYYY-MM-DD HH:mm:ss" in IST
  status: "status", // "Success" | "Cancelled" | "Refunded"
  orderType: "order_type", // "Dine In" | "Pick Up" | "Delivery"
  total: "total",
  tax: "tax_total",
  delivery: "delivery_charges",
  service: "service_charge",
  discount: "discount_total",
  customer: "customer", // { name, phone, email }
  items: "items", // [{ name, category_name, quantity, total, discount }]
} as const;

type Raw = Record<string, unknown>;

function istLocalToUtc(s: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s.trim());
  if (!m) throw new AdapterError(`unrecognised date "${s}"`);
  const [, y, mo, d, h, mi, se] = m;
  return new Date(Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +(se ?? 0)) - 330 * 60_000);
}

function toBill(o: Raw): NormalizedBill {
  const id = o[FIELD_MAP.orderId];
  if (id === undefined || id === null || String(id) === "") throw new AdapterError("missing order id");
  const status = String(o[FIELD_MAP.status] ?? "Success").toLowerCase();
  const type = String(o[FIELD_MAP.orderType] ?? "").toLowerCase();
  const cust = (o[FIELD_MAP.customer] ?? {}) as Raw;
  const rawItems = (o[FIELD_MAP.items] ?? []) as Raw[];
  const phoneRaw = cust.phone ? String(cust.phone) : "";
  return {
    externalId: String(id),
    outletRef: o[FIELD_MAP.restaurantId] ? String(o[FIELD_MAP.restaurantId]) : null,
    billedAt: istLocalToUtc(String(o[FIELD_MAP.createdOn] ?? "")),
    status: status.startsWith("cancel") ? "cancelled" : status.startsWith("refund") ? "refunded" : "paid",
    channel: type.includes("dine") ? "dine_in" : type.includes("pick") || type.includes("take") ? "takeaway" : type.includes("deliver") ? "delivery" : "unknown",
    totalPaise: rupeesToPaise(o[FIELD_MAP.total] ?? "0"),
    taxPaise: rupeesToPaise(o[FIELD_MAP.tax] ?? "0"),
    deliveryPaise: rupeesToPaise(o[FIELD_MAP.delivery] ?? "0"),
    serviceChargePaise: rupeesToPaise(o[FIELD_MAP.service] ?? "0"),
    discountPaise: rupeesToPaise(o[FIELD_MAP.discount] ?? "0"),
    guest: {
      phone: phoneRaw ? toE164(phoneRaw) : null,
      name: cust.name ? String(cust.name) : null,
      email: cust.email ? String(cust.email) : null,
    },
    items: rawItems.map((it) => ({
      name: String(it.name ?? "Item"),
      category: it.category_name ? String(it.category_name) : null,
      quantity: Number(it.quantity ?? 1),
      amountPaise: rupeesToPaise(it.total ?? "0"),
      discounted: rupeesToPaise(it.discount ?? "0") > 0,
    })),
  };
}

export const petpoojaAdapter: PosAdapter = {
  source: "petpooja",
  provisional: true,
  parse(payload: unknown): ParseResult {
    const p = (payload ?? {}) as Raw;
    const list = Array.isArray(p[FIELD_MAP.orders]) ? (p[FIELD_MAP.orders] as Raw[]) : [p];
    const bills: NormalizedBill[] = [];
    const issues: ParseResult["issues"] = [];
    list.forEach((o, index) => {
      try {
        bills.push(toBill(o));
      } catch (e) {
        issues.push({ index, message: (e as Error).message });
      }
    });
    return { bills, issues };
  },
};
