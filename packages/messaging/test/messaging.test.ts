import { createHmac } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { maskPhone, toE164 } from "@wapsi/config";
import {
  DEFAULT_POLICY,
  FakeProvider,
  MetaCloudProvider,
  ProviderError,
  RateNotFoundError,
  affordableMessages,
  aggregatorTrueCost,
  assignGroup,
  budgetAlert,
  budgetMonth,
  campaignRoiScenario,
  canSpend,
  checkTemplateCategory,
  classifyInbound,
  computeLift,
  estimateCost,
  formatMicroINR,
  holdoutWarning,
  inQuietHours,
  microToPaise,
  nextSendableAt,
  parseMetaWebhook,
  pickRate,
  renderTemplate,
  rupeesToMicro,
  suppressionReason,
  templateVariables,
  totalMonthlyCost,
  unitCostMicro,
  verifyMetaSignature,
  type RateCard,
} from "../src/index.js";

const card = (over: Partial<RateCard> = {}): RateCard => ({
  id: "rc1",
  country: "IN",
  category: "marketing",
  rateMicro: 863100,
  taxBps: 1800,
  effectiveFrom: new Date("2026-01-01T00:00:00Z"),
  effectiveTo: null,
  source: "test",
  ...over,
});

describe("rate cards and cost", () => {
  it("reproduces the brief: 8,000 marketing messages ≈ ₹6,900 before GST", () => {
    const e = estimateCost(card(), 8000);
    expect(e.baseMicro).toBe(6_904_800_000);
    expect(microToPaise(e.baseMicro)).toBe(690480);
    expect(e.taxMicro).toBe(1_242_864_000);
    expect(e.totalMicro).toBe(e.baseMicro + e.taxMicro);
    expect(unitCostMicro(card())).toBe(1_018_458);
  });
  it("picks the latest effective card and refuses unknown categories", () => {
    const old = card({ id: "old", effectiveTo: new Date("2026-07-01T00:00:00Z") });
    const nu = card({ id: "new", rateMicro: 900000, effectiveFrom: new Date("2026-07-01T00:00:00Z") });
    expect(pickRate([old, nu], "IN", "marketing", new Date("2026-03-01")).id).toBe("old");
    expect(pickRate([old, nu], "IN", "marketing", new Date("2026-08-01")).id).toBe("new");
    expect(() => pickRate([old, nu], "IN", "authentication", new Date())).toThrow(RateNotFoundError);
    expect(() => estimateCost(card(), -1)).toThrow();
  });
  it("converts units exactly", () => {
    expect(rupeesToMicro("0.8631")).toBe(863100);
    expect(rupeesToMicro("12")).toBe(12_000_000);
    expect(() => rupeesToMicro("1.2.3")).toThrow();
    expect(microToPaise(15000)).toBe(2); // 1.5 → 2 (even)
    expect(microToPaise(25000)).toBe(2); // 2.5 → 2 (even)
    expect(microToPaise(26000)).toBe(3);
    expect(microToPaise(-26000)).toBe(-3);
    expect(formatMicroINR(863100)).toBe("₹0.8631");
    expect(formatMicroINR(6_904_800_000)).toBe("₹6,904.80");
  });
});

describe("budget", () => {
  it("hard-stops at the cap", () => {
    const s = { monthlyCapMicro: 10_000_000, spentThisMonthMicro: 8_000_000 };
    expect(affordableMessages(s, 1_018_458, 100)).toBe(1);
    expect(canSpend(s, 2_000_000)).toBe(true);
    expect(canSpend(s, 2_000_001)).toBe(false);
    expect(budgetAlert(s)).toBe("80_percent");
    expect(budgetAlert({ monthlyCapMicro: 10, spentThisMonthMicro: 10 })).toBe("reached");
    expect(budgetAlert({ monthlyCapMicro: 0, spentThisMonthMicro: 0 })).toBe("reached");
    expect(budgetAlert({ monthlyCapMicro: 10, spentThisMonthMicro: 1 })).toBe("none");
    expect(() => affordableMessages(s, 0, 1)).toThrow();
  });
  it("never allows spending past the cap (property)", () => {
    fc.assert(
      fc.property(fc.nat(1e9), fc.nat(1e9), fc.integer({ min: 1, max: 5e6 }), fc.nat(1e5), (cap, spent, unit, n) => {
        const k = affordableMessages({ monthlyCapMicro: cap, spentThisMonthMicro: spent }, unit, n);
        expect(k).toBeGreaterThanOrEqual(0);
        expect(k).toBeLessThanOrEqual(n);
        if (k > 0) expect(spent + k * unit).toBeLessThanOrEqual(cap);
      }),
    );
  });
  it("keys months in IST", () => {
    expect(budgetMonth(new Date("2026-11-30T19:00:00Z"))).toBe("2026-12");
    expect(budgetMonth(new Date("2026-11-30T18:00:00Z"))).toBe("2026-11");
  });
});

describe("holdout", () => {
  it("is deterministic and close to the requested share", () => {
    expect(assignGroup("c1", "g1", 1000)).toBe(assignGroup("c1", "g1", 1000));
    let control = 0;
    for (let i = 0; i < 20000; i++) if (assignGroup("camp", `guest-${i}`, 1000) === "control") control++;
    expect(control / 20000).toBeGreaterThan(0.09);
    expect(control / 20000).toBeLessThan(0.11);
    expect(assignGroup("c", "g", 0)).toBe("treated");
    expect(() => assignGroup("c", "g", 6000)).toThrow();
  });
  it("warns when holdout is off or small", () => {
    expect(holdoutWarning(0)).toMatch(/off/);
    expect(holdoutWarning(300)).toMatch(/below/);
    expect(holdoutWarning(1000)).toBeNull();
  });
});

describe("lift", () => {
  it("separates attributed from incremental revenue", () => {
    const r = computeLift({ n: 900, converted: 180, revenuePaise: 180 * 60000 }, { n: 100, converted: 10, revenuePaise: 10 * 60000 }, 100000);
    expect(r.treatedRateBps).toBe(2000);
    expect(r.controlRateBps).toBe(1000);
    expect(r.liftBps).toBe(1000);
    expect(r.attributedRevenuePaise).toBe(10_800_000);
    expect(r.incrementalRevenuePaise).toBe(5_400_000);
    expect(r.incrementalVisits).toBe(90);
    expect(r.confidence).toBe("likely_real");
    expect(r.incrementalRoi).toBe(54);
    expect(r.explanation).toContain("deliberately did not message");
  });
  it("reports too early / possible / no control", () => {
    expect(computeLift({ n: 20, converted: 5, revenuePaise: 0 }, { n: 5, converted: 1, revenuePaise: 0 }, 0).confidence).toBe("too_early");
    expect(computeLift({ n: 900, converted: 135, revenuePaise: 0 }, { n: 100, converted: 11, revenuePaise: 0 }, 0).confidence).toBe("possible");
    expect(computeLift({ n: 900, converted: 100, revenuePaise: 0 }, { n: 100, converted: 11, revenuePaise: 0 }, 0).confidence).toBe("too_early");
    const nc = computeLift({ n: 100, converted: 10, revenuePaise: 5000 }, null, 100);
    expect(nc.confidence).toBe("no_control");
    expect(nc.incrementalRevenuePaise).toBeNull();
    expect(nc.attributedRevenuePaise).toBe(5000);
    expect(computeLift({ n: 0, converted: 0, revenuePaise: 0 }, { n: 0, converted: 0, revenuePaise: 0 }, 0).confidence).toBe("no_control");
  });
});

describe("suppression", () => {
  const now = new Date("2026-12-01T06:00:00Z");
  it("requires consent, honours opt-out, caps marketing frequency", () => {
    const base = { consented: true, optedOut: false, recentMarketingSends: [] as Date[] };
    expect(suppressionReason(DEFAULT_POLICY, base, "marketing", now)).toBeNull();
    expect(suppressionReason(DEFAULT_POLICY, { ...base, consented: false }, "utility", now)).toBe("no_consent");
    expect(suppressionReason(DEFAULT_POLICY, { ...base, optedOut: true }, "utility", now)).toBe("opted_out");
    const two = [new Date("2026-11-29T06:00:00Z"), new Date("2026-11-30T06:00:00Z")];
    expect(suppressionReason(DEFAULT_POLICY, { ...base, recentMarketingSends: two }, "marketing", now)).toBe("frequency_cap");
    expect(suppressionReason(DEFAULT_POLICY, { ...base, recentMarketingSends: two }, "utility", now)).toBeNull();
  });
  it("computes quiet hours in IST across midnight", () => {
    expect(inQuietHours(DEFAULT_POLICY, new Date("2026-12-01T16:00:00Z"))).toBe(true); // 21:30 IST
    expect(inQuietHours(DEFAULT_POLICY, new Date("2026-12-01T02:00:00Z"))).toBe(true); // 07:30 IST
    expect(inQuietHours(DEFAULT_POLICY, new Date("2026-12-01T06:00:00Z"))).toBe(false); // 11:30 IST
    expect(inQuietHours({ quietStartMinute: 60, quietEndMinute: 120 }, new Date("2026-11-30T19:45:00Z"))).toBe(true); // 01:15 IST
    expect(inQuietHours({ quietStartMinute: 0, quietEndMinute: 0 }, now)).toBe(false);
    expect(nextSendableAt(DEFAULT_POLICY, new Date("2026-12-01T16:00:00Z")).toISOString()).toBe("2026-12-02T03:30:00.000Z");
    expect(nextSendableAt(DEFAULT_POLICY, new Date("2026-12-01T02:00:00Z")).toISOString()).toBe("2026-12-01T03:30:00.000Z");
    expect(nextSendableAt(DEFAULT_POLICY, now)).toBe(now);
  });
});

describe("inbound and templates", () => {
  it("recognises STOP in English, Hinglish and Hindi", () => {
    for (const t of ["STOP", "stop.", " Unsubscribe ", "band karo", "रोकें", "बंद करो"]) expect(classifyInbound(t)).toBe("opt_out");
    expect(classifyInbound("START")).toBe("opt_in");
    expect(classifyInbound("don't stop the music")).toBe("other");
  });
  it("flags promotional utility templates", () => {
    const c = checkTemplateCategory("Get 20% off this weekend! Use code HELLO", "utility");
    expect(c.suggested).toBe("marketing");
    expect(c.warning).toMatch(/marketing/);
    expect(checkTemplateCategory("Your points balance is {{1}}", "utility")).toMatchObject({ suggested: "utility", warning: null });
    expect(checkTemplateCategory("Hello {{1}}", "marketing").suggested).toBe("marketing");
  });
  it("validates and renders placeholders", () => {
    expect(templateVariables("Hi {{1}}, you have {{2}} points, {{1}}")).toEqual({ count: 2, valid: true });
    expect(templateVariables("Hi {{2}}").valid).toBe(false);
    expect(renderTemplate("Hi {{1}}, {{2}} pts {{3}}", ["Asha", "80"])).toBe("Hi Asha, 80 pts ");
  });
});

describe("providers and webhooks", () => {
  it("fake provider records sends and can fail", async () => {
    const p = new FakeProvider({ failFor: (to) => to.endsWith("0") });
    expect((await p.sendTemplate({ to: "+919876543211", templateName: "t", languageCode: "en", variables: [], clientRef: "x" })).providerMessageId).toBe("fake.x");
    await expect(p.sendTemplate({ to: "+919876543210", templateName: "t", languageCode: "en", variables: [], clientRef: "y" })).rejects.toBeInstanceOf(ProviderError);
    expect(p.sent).toHaveLength(1);
  });
  it("meta provider builds the Cloud API request and maps errors", async () => {
    let captured: { url: string; init: RequestInit } | null = null;
    const ok = (async (url: string, init: RequestInit) => {
      captured = { url, init };
      return new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const p = new MetaCloudProvider({ phoneNumberId: "123", accessToken: "tok", graphVersion: "v23.0", fetchImpl: ok });
    const r = await p.sendTemplate({ to: "+919876543210", templateName: "welcome", languageCode: "hi", variables: ["Asha"], clientRef: "ref1" });
    expect(r.providerMessageId).toBe("wamid.1");
    expect(captured!.url).toBe("https://graph.facebook.com/v23.0/123/messages");
    const body = JSON.parse(String(captured!.init.body));
    expect(body.to).toBe("919876543210");
    expect(body.template.components[0].parameters[0].text).toBe("Asha");
    const noVars = await p.sendTemplate({ to: "+919876543210", templateName: "w", languageCode: "en", variables: [], clientRef: "r" });
    expect(noVars.providerMessageId).toBe("wamid.1");

    const bad = (async () => new Response(JSON.stringify({ error: { message: "rate" } }), { status: 429 })) as unknown as typeof fetch;
    const e = await new MetaCloudProvider({ phoneNumberId: "1", accessToken: "t", graphVersion: "v23.0", fetchImpl: bad })
      .sendTemplate({ to: "+919876543210", templateName: "w", languageCode: "en", variables: [], clientRef: "r" })
      .catch((x) => x);
    expect(e).toBeInstanceOf(ProviderError);
    expect(e.retryable).toBe(true);
    const bad2 = (async () => new Response("not json", { status: 400 })) as unknown as typeof fetch;
    const e2 = await new MetaCloudProvider({ phoneNumberId: "1", accessToken: "t", graphVersion: "v23.0", fetchImpl: bad2 })
      .sendTemplate({ to: "+919876543210", templateName: "w", languageCode: "en", variables: [], clientRef: "r" })
      .catch((x) => x);
    expect(e2.retryable).toBe(false);
  });
  it("verifies Meta signatures", () => {
    const body = '{"a":1}';
    const sig = "sha256=" + createHmac("sha256", "secret").update(body).digest("hex");
    expect(verifyMetaSignature(body, sig, "secret")).toBe(true);
    expect(verifyMetaSignature(body, sig, "other")).toBe(false);
    expect(verifyMetaSignature(body, undefined, "secret")).toBe(false);
    expect(verifyMetaSignature(body, "sha256=abcd", "secret")).toBe(false);
  });
  it("parses statuses and inbound messages", () => {
    const p = parseMetaWebhook({
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "PN" },
                statuses: [
                  { id: "wamid.1", status: "delivered", timestamp: "1764576000", pricing: { billable: true, category: "marketing" }, biz_opaque_callback_data: "ref" },
                  { id: "wamid.2", status: "failed", timestamp: "1764576000", errors: [{ title: "Re-engagement" }] },
                  { id: "wamid.3", status: "deleted", timestamp: "1" },
                ],
                messages: [
                  { from: "919876543210", type: "text", timestamp: "1764576000", text: { body: "STOP" } },
                  { from: "919876543210", type: "button", timestamp: "1764576000", button: { text: "Stop promotions" } },
                  { from: "919876543210", type: "image", timestamp: "1764576000" },
                  { from: "919876543210", type: "text", timestamp: "1764576000", text: {} },
                ],
              },
            },
          ],
        },
      ],
    });
    expect(p.statuses).toHaveLength(2);
    expect(p.statuses[0]).toMatchObject({ billable: true, clientRef: "ref", pricingCategory: "marketing" });
    expect(p.statuses[1]).toMatchObject({ billable: null, errorTitle: "Re-engagement", clientRef: null });
    expect(p.inbound).toHaveLength(2);
    expect(p.inbound[0]).toMatchObject({ from: "+919876543210", text: "STOP", phoneNumberId: "PN" });
    expect(parseMetaWebhook(null)).toEqual({ statuses: [], inbound: [] });
  });
});

describe("calculators", () => {
  it("total monthly cost shows messages as the real cost", () => {
    const c = totalMonthlyCost({ outlets: 1, planMonthlyPaisePerOutlet: 169900, marketingMessagesPerMonth: 8000, utilityMessagesPerMonth: 2000, marketingRateMicro: 863100, utilityRateMicro: 115000, taxBps: 1800 });
    expect(c.messagesPaise).toBe(713480);
    expect(c.subscriptionPaise).toBe(169900);
    expect(c.totalPaise).toBe(c.subscriptionPaise + c.messagesPaise + c.taxPaise);
    expect(c.messageShareBps).toBeGreaterThan(7000);
    expect(totalMonthlyCost({ outlets: 0, planMonthlyPaisePerOutlet: 0, marketingMessagesPerMonth: 0, utilityMessagesPerMonth: 0, marketingRateMicro: 1, utilityRateMicro: 1, taxBps: 0 }).messageShareBps).toBe(0);
  });
  it("aggregator true cost", () => {
    const r = aggregatorTrueCost({ orderValuePaise: 50000, commissionBps: 2500, fixedFeesPaise: 1000, restaurantFundedDiscountBps: 500, taxOnFeesBps: 1800, ordersPerMonth: 100 });
    expect(r.deductionsPerOrderPaise).toBe(12500 + 1000 + 2500 + 2430);
    expect(r.effectiveDeductionBps).toBe(3686);
    expect(r.monthlyDeductionsPaise).toBe(r.deductionsPerOrderPaise * 100);
    expect(aggregatorTrueCost({ orderValuePaise: 0, commissionBps: 0, fixedFeesPaise: 0, restaurantFundedDiscountBps: 0, taxOnFeesBps: 0, ordersPerMonth: 0 }).effectiveDeductionBps).toBe(0);
  });
  it("campaign ROI scenario with break-even", () => {
    const r = campaignRoiScenario({ audience: 120, rateMicro: 863100, taxBps: 0, assumedLiftBps: 500, averageBillPaise: 60000 });
    expect(r.costPaise).toBe(10357); // ≈ ₹104 for 120 guests, matching the brief's copilot example
    expect(r.extraVisits).toBe(6);
    expect(r.extraRevenuePaise).toBe(360000);
    expect(r.breakEvenLiftBps).toBe(15);
    expect(campaignRoiScenario({ audience: 0, rateMicro: 1, taxBps: 0, assumedLiftBps: 0, averageBillPaise: 0 }).breakEvenLiftBps).toBeNull();
  });
});

describe("phone numbers", () => {
  it("normalises Indian numbers and rejects junk", () => {
    expect(toE164("98765 43210")).toBe("+919876543210");
    expect(toE164("098765-43210")).toBe("+919876543210");
    expect(toE164("919876543210")).toBe("+919876543210");
    expect(toE164("+91 98765 43210")).toBe("+919876543210");
    expect(toE164("0091 9876543210")).toBe("+919876543210");
    expect(toE164("+1 415 555 0100")).toBe("+14155550100");
    expect(toE164("12345")).toBeNull();
    expect(toE164("5876543210")).toBeNull();
    expect(toE164("")).toBeNull();
    expect(toE164("abc")).toBeNull();
    expect(toE164("4155550100", "+1")).toBe("+14155550100");
    expect(maskPhone("+919876543210")).toBe("+91 ●●●●● ●3210");
    expect(maskPhone("+14155550100")).toBe("+14 ●●●●● ●0100");
  });
});
