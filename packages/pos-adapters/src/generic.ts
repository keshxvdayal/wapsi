import { FormatRegistry, Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import { toE164 } from "@wapsi/config";
import type { NormalizedBill, ParseResult, PosAdapter } from "./types.js";

if (!FormatRegistry.Has("date-time"))
  FormatRegistry.Set("date-time", (v) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(v) && !Number.isNaN(Date.parse(v)));

const Paise = Type.Integer({ minimum: 0 });

/** Our public, documented bill format (POST /v1/bills and the generic webhook). Amounts in paise. */
export const GenericBill = Type.Object({
  external_id: Type.String({ minLength: 1, maxLength: 128 }),
  outlet_ref: Type.Optional(Type.String({ maxLength: 128 })),
  billed_at: Type.String({ format: "date-time" }),
  status: Type.Optional(Type.Union([Type.Literal("paid"), Type.Literal("refunded"), Type.Literal("cancelled")])),
  channel: Type.Optional(
    Type.Union([Type.Literal("dine_in"), Type.Literal("takeaway"), Type.Literal("delivery"), Type.Literal("aggregator"), Type.Literal("unknown")]),
  ),
  total_paise: Paise,
  tax_paise: Type.Optional(Paise),
  delivery_paise: Type.Optional(Paise),
  service_charge_paise: Type.Optional(Paise),
  discount_paise: Type.Optional(Paise),
  customer: Type.Optional(
    Type.Object({
      phone: Type.Optional(Type.String({ maxLength: 20 })),
      name: Type.Optional(Type.String({ maxLength: 120 })),
      email: Type.Optional(Type.String({ maxLength: 200 })),
    }),
  ),
  items: Type.Optional(
    Type.Array(
      Type.Object({
        name: Type.String({ maxLength: 200 }),
        category: Type.Optional(Type.String({ maxLength: 80 })),
        quantity: Type.Optional(Type.Number({ minimum: 0 })),
        amount_paise: Paise,
        discounted: Type.Optional(Type.Boolean()),
      }),
      { maxItems: 500 },
    ),
  ),
});
export type GenericBill = Static<typeof GenericBill>;

export const GenericPayload = Type.Object({ bills: Type.Array(GenericBill, { minItems: 1, maxItems: 500 }) });

export function normalizeGeneric(b: GenericBill): NormalizedBill {
  const phone = b.customer?.phone ? toE164(b.customer.phone) : null;
  return {
    externalId: b.external_id,
    outletRef: b.outlet_ref ?? null,
    billedAt: new Date(b.billed_at),
    status: b.status ?? "paid",
    channel: b.channel ?? "unknown",
    totalPaise: b.total_paise,
    taxPaise: b.tax_paise ?? 0,
    deliveryPaise: b.delivery_paise ?? 0,
    serviceChargePaise: b.service_charge_paise ?? 0,
    discountPaise: b.discount_paise ?? 0,
    guest: { phone, name: b.customer?.name ?? null, email: b.customer?.email ?? null },
    items: (b.items ?? []).map((i) => ({
      name: i.name,
      category: i.category ?? null,
      quantity: i.quantity ?? 1,
      amountPaise: i.amount_paise,
      discounted: i.discounted ?? false,
    })),
  };
}

export const genericAdapter: PosAdapter = {
  source: "generic",
  provisional: false,
  parse(payload: unknown): ParseResult {
    if (!Value.Check(GenericPayload, payload)) {
      const first = [...Value.Errors(GenericPayload, payload)][0];
      return { bills: [], issues: [{ index: -1, message: `${first?.path ?? ""} ${first?.message ?? "invalid payload"}`.trim() }] };
    }
    const bills: NormalizedBill[] = [];
    const issues: ParseResult["issues"] = [];
    payload.bills.forEach((b, index) => {
      const n = normalizeGeneric(b);
      if (Number.isNaN(n.billedAt.getTime())) issues.push({ index, message: "billed_at is not a valid date" });
      else if (b.customer?.phone && !n.guest.phone) issues.push({ index, message: "customer.phone is not a valid number" });
      else bills.push(n);
    });
    return { bills, issues };
  },
};
