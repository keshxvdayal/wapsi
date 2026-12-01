import { describe, expect, it } from "vitest";
import {
  annualFromMonthly,
  checkFeature,
  checkLimit,
  computeGst,
  financialYear,
  invoiceNumber,
  isValidGstin,
  parseEntitlements,
  prorate,
  stateFromGstin,
} from "../src/index.js";

describe("GST", () => {
  const lines = [{ description: "Core plan, 1 outlet", amountPaise: 169900, sac: "998314" }];
  it("splits CGST/SGST intra-state", () => {
    const g = computeGst({ lines, supplierState: "29", customerState: "29", gstRateBps: 1800 });
    expect(g).toEqual({ subtotalPaise: 169900, cgstPaise: 15291, sgstPaise: 15291, igstPaise: 0, totalPaise: 200482, intraState: true });
  });
  it("uses IGST inter-state and handles odd paise", () => {
    const g = computeGst({ lines: [{ description: "x", amountPaise: 1001, sac: "s" }], supplierState: "29", customerState: "27", gstRateBps: 1800 });
    expect(g.igstPaise).toBe(180);
    expect(g.cgstPaise + g.sgstPaise).toBe(0);
    const odd = computeGst({ lines: [{ description: "x", amountPaise: 1003, sac: "s" }], supplierState: "29", customerState: "29", gstRateBps: 1800 });
    expect(odd.cgstPaise + odd.sgstPaise).toBe(181);
    expect(() => computeGst({ lines: [{ description: "x", amountPaise: -1, sac: "s" }], supplierState: "1", customerState: "1", gstRateBps: 1 })).toThrow();
  });
  it("validates GSTIN checksum", () => {
    expect(isValidGstin("27AAPFU0939F1ZV")).toBe(true);
    expect(isValidGstin("27AAPFU0939F1ZX")).toBe(false);
    expect(isValidGstin("nonsense")).toBe(false);
    expect(stateFromGstin("27AAPFU0939F1ZV")).toBe("27");
  });
  it("numbers invoices per Indian financial year", () => {
    expect(financialYear(new Date("2026-03-31T18:29:00Z"))).toBe("2025-26");
    expect(financialYear(new Date("2026-03-31T18:31:00Z"))).toBe("2026-27");
    expect(invoiceNumber("WP", new Date("2026-12-01T00:00:00Z"), 42)).toBe("WP/2026-27/00042");
    expect(() => invoiceNumber("TOOLONG", new Date(), 1)).toThrow();
  });
});

describe("proration and plans", () => {
  const s = new Date("2026-12-01T00:00:00Z");
  const e = new Date("2026-12-31T00:00:00Z");
  it("charges or credits the unused part in the customer's favour", () => {
    expect(prorate(169900, 319900, s, e, new Date("2026-12-16T00:00:00Z"))).toBe(75000);
    expect(prorate(319900, 169900, s, e, new Date("2026-12-16T00:00:00Z"))).toBe(-75000);
    expect(prorate(100, 200, s, e, new Date("2026-11-01T00:00:00Z"))).toBe(100);
    expect(prorate(100, 200, s, e, new Date("2027-01-01T00:00:00Z"))).toBe(0);
    expect(prorate(0, 100, s, new Date("2026-12-01T08:00:00Z"), new Date("2026-12-01T05:20:00Z"))).toBe(33);
    expect(() => prorate(1, 2, e, s, s)).toThrow();
    expect(annualFromMonthly(169900)).toBe(1699000);
  });
  it("enforces entitlements and always keeps data export", () => {
    const free = parseEntitlements({ maxOutlets: 1, maxActiveGuests: 500, campaigns: false, dataExport: false });
    expect(free.dataExport).toBe(true);
    expect(checkLimit(free, "maxOutlets", 0, "core")).toEqual({ ok: true });
    const r = checkLimit(free, "maxOutlets", 1, "core");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/Existing data stays/);
    expect(checkLimit(free, "maxActiveGuests", 500, null).ok).toBe(false);
    expect(checkFeature(free, "campaigns", "core").ok).toBe(false);
    const unlimited = parseEntitlements({ maxOutlets: null, campaigns: true });
    expect(checkLimit(unlimited, "maxOutlets", 10_000, null).ok).toBe(true);
    expect(checkFeature(unlimited, "campaigns", null).ok).toBe(true);
  });
});
