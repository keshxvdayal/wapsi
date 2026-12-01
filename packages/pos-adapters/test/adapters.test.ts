import { describe, expect, it } from "vitest";
import {
  AdapterError,
  genericAdapter,
  getAdapter,
  listAdapters,
  mapCsv,
  parseCsv,
  parseIndianDate,
  petpoojaAdapter,
  rupeesToPaise,
  signWebhook,
  suggestMapping,
  verifyWebhook,
} from "../src/index.js";

describe("amounts", () => {
  it("parses rupee strings without float error", () => {
    expect(rupeesToPaise("123.45")).toBe(12345);
    expect(rupeesToPaise("₹1,234")).toBe(123400);
    expect(rupeesToPaise("Rs. 99.9")).toBe(9990);
    expect(rupeesToPaise("10.999")).toBe(1099);
    expect(rupeesToPaise(0.1 + 0.2)).toBe(30);
    expect(() => rupeesToPaise("abc")).toThrow(AdapterError);
    expect(() => rupeesToPaise(-1)).toThrow();
    expect(() => rupeesToPaise(null)).toThrow();
  });
});

describe("webhook signatures", () => {
  const now = new Date("2026-12-01T10:00:00Z");
  it("round-trips and rejects tampering, replay and junk", () => {
    const body = '{"bills":[]}';
    const h = signWebhook("s3cret", body, now);
    expect(verifyWebhook("s3cret", body, h, now)).toEqual({ ok: true });
    expect(verifyWebhook("s3cret", body + " ", h, now)).toEqual({ ok: false, reason: "mismatch" });
    expect(verifyWebhook("other", body, h, now)).toEqual({ ok: false, reason: "mismatch" });
    expect(verifyWebhook("s3cret", body, h, new Date(now.getTime() + 301_000))).toEqual({ ok: false, reason: "expired" });
    expect(verifyWebhook("s3cret", body, undefined, now)).toEqual({ ok: false, reason: "missing" });
    expect(verifyWebhook("s3cret", body, "t=abc,v1=zz", now)).toEqual({ ok: false, reason: "malformed" });
  });
});

describe("generic adapter", () => {
  it("normalises valid bills and reports bad rows", () => {
    const r = genericAdapter.parse({
      bills: [
        { external_id: "B1", billed_at: "2026-12-01T10:00:00Z", total_paise: 80000, tax_paise: 4000, customer: { phone: "98765 43210", name: "Asha" }, items: [{ name: "Latte", amount_paise: 20000 }] },
        { external_id: "B2", billed_at: "2026-12-01T10:00:00Z", total_paise: 100, customer: { phone: "123" } },
        { external_id: "B3", billed_at: "2026-12-01T10:00:00Z", total_paise: 100, status: "refunded", channel: "delivery" },
      ],
    });
    expect(r.bills).toHaveLength(2);
    expect(r.bills[0]!.guest.phone).toBe("+919876543210");
    expect(r.bills[0]!.items[0]!.quantity).toBe(1);
    expect(r.bills[1]).toMatchObject({ status: "refunded", channel: "delivery", guest: { phone: null } });
    expect(r.issues).toEqual([{ index: 1, message: "customer.phone is not a valid number" }]);
  });
  it("rejects invalid payloads", () => {
    const r = genericAdapter.parse({ bills: [{ external_id: "x", total_paise: -5 }] });
    expect(r.bills).toHaveLength(0);
    expect(r.issues[0]!.index).toBe(-1);
    expect(genericAdapter.parse(null).issues).toHaveLength(1);
  });
});

describe("petpooja (provisional) adapter", () => {
  it("is flagged provisional and maps the assumed shape", () => {
    expect(petpoojaAdapter.provisional).toBe(true);
    const r = petpoojaAdapter.parse({
      orders: [
        {
          order_id: 9001,
          restaurant_id: "R1",
          created_on: "2026-12-01 20:15:00",
          status: "Success",
          order_type: "Dine In",
          total: "1180.00",
          tax_total: "180.00",
          customer: { name: "Ravi", phone: "9876543210" },
          items: [{ name: "Paneer Tikka", category_name: "Starters", quantity: 1, total: "500", discount: "50" }, {}],
        },
        { order_id: "", created_on: "2026-12-01 20:15:00" },
        { order_id: 9002, created_on: "bad" },
        { order_id: 9003, created_on: "2026-12-01 20:15", status: "Cancelled", order_type: "Pick Up" },
        { order_id: 9004, created_on: "2026-12-01 20:15", status: "Refunded", order_type: "Delivery" },
        { order_id: 9005, created_on: "2026-12-01 20:15", order_type: "Other" },
      ],
    });
    expect(r.issues.map((i) => i.index)).toEqual([1, 2]);
    expect(r.bills[0]).toMatchObject({ externalId: "9001", outletRef: "R1", channel: "dine_in", totalPaise: 118000, taxPaise: 18000 });
    expect(r.bills[0]!.billedAt.toISOString()).toBe("2026-12-01T14:45:00.000Z");
    expect(r.bills[0]!.items[0]).toMatchObject({ discounted: true, category: "Starters" });
    expect(r.bills[0]!.items[1]).toMatchObject({ name: "Item", category: null, amountPaise: 0 });
    expect(r.bills.slice(1).map((b) => [b.status, b.channel])).toEqual([["cancelled", "takeaway"], ["refunded", "delivery"], ["paid", "unknown"]]);
    expect(r.bills[1]!.guest.phone).toBeNull();
    // Single order (not wrapped)
    expect(petpoojaAdapter.parse({ order_id: 1, created_on: "2026-12-01 10:00:00" }).bills).toHaveLength(1);
    expect(petpoojaAdapter.parse(undefined).issues).toHaveLength(1);
  });
  it("registry lists adapters", () => {
    expect(getAdapter("petpooja")).toBe(petpoojaAdapter);
    expect(getAdapter("nope")).toBeNull();
    expect(listAdapters()).toContainEqual({ source: "petpooja", provisional: true });
  });
});

describe("CSV", () => {
  it("parses quotes, escaped quotes, CRLF, embedded newlines and BOM", () => {
    const rows = parseCsv('﻿a,b,c\r\n"x, y","he said ""hi""","multi\nline"\n\n1,2,3');
    expect(rows).toEqual([["a", "b", "c"], ["x, y", 'he said "hi"', "multi\nline"], ["1", "2", "3"]]);
    expect(parseCsv("a,b")).toEqual([["a", "b"]]);
    expect(parseCsv("a,b\n")).toEqual([["a", "b"]]);
  });
  it("suggests a mapping from common header names", () => {
    expect(suggestMapping(["Mobile No", "Bill Amount", "Bill Date", "Bill No", "Customer Name", "GST", "DOB"])).toEqual({
      phone: "Mobile No",
      amount: "Bill Amount",
      billedAt: "Bill Date",
      externalId: "Bill No",
      name: "Customer Name",
      tax: "GST",
      birthday: "DOB",
    });
  });
  it("parses Indian and ISO dates as IST", () => {
    expect(parseIndianDate("01/12/2026 08:30 pm").toISOString()).toBe("2026-12-01T15:00:00.000Z");
    expect(parseIndianDate("1-12-2026").toISOString()).toBe("2026-11-30T18:30:00.000Z");
    expect(parseIndianDate("2026-12-01 20:30").toISOString()).toBe("2026-12-01T15:00:00.000Z");
    expect(parseIndianDate("2026-12-01T10:00:00Z").toISOString()).toBe("2026-12-01T10:00:00.000Z");
    expect(parseIndianDate("01/12/2026 12:10 am").toISOString()).toBe("2026-11-30T18:40:00.000Z");
    expect(() => parseIndianDate("13/13/2026")).toThrow();
    expect(() => parseIndianDate("yesterday")).toThrow();
  });
  it("maps rows, keeps going past bad rows and reports line numbers", () => {
    const csv = [
      "Mobile,Amount,Date,Bill No,Name,DOB",
      "9876543210,800,01/12/2026,B1,Asha,15/08/1990",
      "12345,500,01/12/2026,B2,Bad,",
      "9876543211,abc,01/12/2026,B3,,",
      "9876543212,250.50,,,,",
    ].join("\n");
    const now = new Date("2026-12-01T12:00:00Z");
    const r = mapCsv(csv, { phone: "Mobile", amount: "Amount", billedAt: "Date", externalId: "Bill No", name: "Name", birthday: "DOB" }, { now });
    expect(r.bills).toHaveLength(2);
    expect(r.bills[0]).toMatchObject({ externalId: "B1", totalPaise: 80000, guest: { name: "Asha" } });
    expect(r.extras[0]!.birthday).toBe("08-15");
    expect(r.bills[1]!.externalId).toBe(`csv:+919876543212:${now.toISOString()}:25050`);
    expect(r.issues.map((i) => i.index)).toEqual([3, 4]);
    expect(mapCsv(csv, { phone: "Nope", amount: "Amount" }).issues[0]!.index).toBe(-1);
    const capped = mapCsv(csv, { phone: "Mobile", amount: "Amount" }, { maxRows: 1 });
    expect(capped.bills).toHaveLength(1);
    expect(capped.issues[0]!.message).toMatch(/first 1 rows/);
  });
});
