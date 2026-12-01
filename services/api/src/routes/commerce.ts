import { Type } from "@sinclair/typebox";
import { withTenant } from "@wapsi/db";
import { assertOutletAccess, tenantCtx } from "../app.js";
import type { AppDeps } from "../deps.js";
import { notFound } from "../errors.js";
import { applySuggestion, suggestions, weeklySummary } from "../modules/assistant.js";
import { completeCheckout, createCheckout } from "../modules/billing.js";
import { listPlans, membershipOverview, savePlan, sellMembership } from "../modules/memberships.js";
import { applyOffer, createOffer, listOffers, listRewardItems, saveRewardItem, setOfferActive } from "../modules/offers.js";
import type { App } from "./types.js";
import { IdParams, Paise, Uuid } from "./types.js";

export async function commerceRoutes(app: App, deps: AppDeps) {
  const db = deps.db;

  // ---------- rewards catalogue ----------
  app.get("/reward-items", { schema: { tags: ["rewards"] } }, async (req) => {
    const ctx = tenantCtx(req, "guests.write");
    return withTenant(db, ctx.tenantId, async (tx) => ({ items: await listRewardItems(tx) }));
  });

  const RewardBody = Type.Object({
    name: Type.String({ minLength: 1, maxLength: 80 }),
    description: Type.Optional(Type.String({ maxLength: 200 })),
    emoji: Type.Optional(Type.String({ maxLength: 8 })),
    costUnits: Type.Integer({ minimum: 1, maximum: 1_000_000 }),
    valuePaise: Paise,
    active: Type.Optional(Type.Boolean()),
  });
  app.post("/reward-items", { schema: { tags: ["rewards"], body: RewardBody } }, async (req) => {
    const ctx = tenantCtx(req, "programs.write");
    return withTenant(db, ctx.tenantId, (tx) => saveRewardItem(tx, ctx.tenantId, req.body, ctx.userId));
  });
  app.put("/reward-items/:id", { schema: { tags: ["rewards"], params: IdParams, body: RewardBody } }, async (req) => {
    const ctx = tenantCtx(req, "programs.write");
    return withTenant(db, ctx.tenantId, (tx) => saveRewardItem(tx, ctx.tenantId, { ...req.body, id: req.params.id }, ctx.userId));
  });

  // ---------- offers ----------
  app.get("/offers", { schema: { tags: ["offers"] } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, async (tx) => ({ offers: await listOffers(tx) }));
  });

  app.post(
    "/offers",
    {
      schema: {
        tags: ["offers"],
        body: Type.Object({
          code: Type.String({ minLength: 3, maxLength: 16 }),
          title: Type.String({ minLength: 1, maxLength: 80 }),
          kind: Type.Union([Type.Literal("percent"), Type.Literal("flat"), Type.Literal("free_item")]),
          percentBps: Type.Optional(Type.Integer({ minimum: 1, maximum: 10000 })),
          flatPaise: Type.Optional(Type.Integer({ minimum: 1 })),
          freeItem: Type.Optional(Type.String({ maxLength: 80 })),
          maxDiscountPaise: Type.Optional(Type.Integer({ minimum: 1 })),
          minBillPaise: Type.Optional(Paise),
          endsAt: Type.Optional(Type.Union([Type.String({ format: "date-time" }), Type.Null()])),
          perGuestLimit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
          totalLimit: Type.Optional(Type.Union([Type.Integer({ minimum: 1 }), Type.Null()])),
        }),
      },
    },
    async (req) => {
      const ctx = tenantCtx(req, "campaigns.write");
      return withTenant(db, ctx.tenantId, (tx) => createOffer(tx, ctx.tenantId, req.body, ctx.userId));
    },
  );

  app.post("/offers/:id/active", { schema: { tags: ["offers"], params: IdParams, body: Type.Object({ active: Type.Boolean() }) } }, async (req) => {
    const ctx = tenantCtx(req, "campaigns.write");
    await withTenant(db, ctx.tenantId, (tx) => setOfferActive(tx, ctx.tenantId, req.params.id, req.body.active, ctx.userId));
    return { active: req.body.active };
  });

  /** Counter: preview (dryRun) or record an offer use. */
  app.post(
    "/offers/apply",
    {
      schema: {
        tags: ["offers"],
        body: Type.Object({
          code: Type.String({ minLength: 3, maxLength: 16 }),
          outletId: Uuid,
          billTotalPaise: Paise,
          guestId: Type.Optional(Type.Union([Uuid, Type.Null()])),
          idempotencyKey: Type.String({ minLength: 8, maxLength: 128 }),
          preview: Type.Optional(Type.Boolean()),
        }),
      },
    },
    async (req) => {
      const ctx = tenantCtx(req, "redeem");
      assertOutletAccess(ctx, req.body.outletId);
      const r = await withTenant(db, ctx.tenantId, (tx) => applyOffer(tx, ctx.tenantId, { ...req.body, guestId: req.body.guestId ?? null }, ctx.userId));
      return { code: r.offer.code, title: r.offer.title, kind: r.offer.kind, freeItem: r.offer.free_item, discountPaise: r.discountPaise, replayed: r.replayed };
    },
  );

  // ---------- memberships ----------
  app.get("/memberships", { schema: { tags: ["memberships"] } }, async (req) => {
    const ctx = tenantCtx(req, "guests.write");
    return withTenant(db, ctx.tenantId, async (tx) => ({ plans: await listPlans(tx), ...(await membershipOverview(tx)) }));
  });

  const PlanBody = Type.Object({
    name: Type.String({ minLength: 1, maxLength: 60 }),
    pricePaise: Type.Integer({ minimum: 100 }),
    durationDays: Type.Integer({ minimum: 7, maximum: 730 }),
    discountBps: Type.Integer({ minimum: 0, maximum: 5000 }),
    pointsMultiplierBps: Type.Integer({ minimum: 10000, maximum: 50000 }),
    perks: Type.String({ maxLength: 300 }),
    active: Type.Optional(Type.Boolean()),
  });
  app.post("/membership-plans", { schema: { tags: ["memberships"], body: PlanBody } }, async (req) => {
    const ctx = tenantCtx(req, "programs.write");
    return withTenant(db, ctx.tenantId, (tx) => savePlan(tx, ctx.tenantId, req.body, ctx.userId));
  });
  app.put("/membership-plans/:id", { schema: { tags: ["memberships"], params: IdParams, body: PlanBody } }, async (req) => {
    const ctx = tenantCtx(req, "programs.write");
    return withTenant(db, ctx.tenantId, (tx) => savePlan(tx, ctx.tenantId, { ...req.body, id: req.params.id }, ctx.userId));
  });

  app.post(
    "/memberships/sell",
    {
      schema: {
        tags: ["memberships"],
        body: Type.Object({
          planId: Uuid,
          guestId: Uuid,
          outletId: Uuid,
          paymentMethod: Type.Union([Type.Literal("cash"), Type.Literal("upi"), Type.Literal("card")]),
          idempotencyKey: Type.String({ minLength: 8, maxLength: 128 }),
        }),
      },
    },
    async (req) => {
      const ctx = tenantCtx(req, "guests.write");
      assertOutletAccess(ctx, req.body.outletId);
      return withTenant(db, ctx.tenantId, (tx) => sellMembership(tx, ctx.tenantId, req.body, ctx.userId));
    },
  );

  // ---------- assistant ----------
  app.get("/assistant", { schema: { tags: ["assistant"] } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, async (tx) => ({ suggestions: await suggestions(tx, ctx.tenantId) }));
  });

  app.get("/assistant/summary", { schema: { tags: ["assistant"] }, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, async (tx) => {
      const org = await tx.query<{ name: string }>("select name from organizations where id = $1", [ctx.tenantId]);
      return weeklySummary(tx, org.rows[0]?.name.replace(" (DEMO)", "") ?? "your restaurant", await suggestions(tx, ctx.tenantId));
    });
  });

  app.post("/assistant/approve", { schema: { tags: ["assistant"], body: Type.Object({ id: Type.String({ maxLength: 80 }) }) } }, async (req) => {
    const ctx = tenantCtx(req, "campaigns.approve");
    return withTenant(db, ctx.tenantId, async (tx) => {
      const s = (await suggestions(tx, ctx.tenantId)).find((x) => x.id === req.body.id);
      if (!s) throw notFound("That suggestion no longer applies");
      return applySuggestion(tx, ctx.tenantId, s, ctx.userId);
    });
  });

  // ---------- plan checkout (Razorpay) ----------
  const CheckoutBody = Type.Object({
    planCode: Type.String(),
    interval: Type.Union([Type.Literal("month"), Type.Literal("year")]),
    outlets: Type.Integer({ minimum: 1, maximum: 10000, default: 1 }),
    gstin: Type.Optional(Type.String({ maxLength: 15 })),
  });
  app.post("/billing/checkout", { schema: { tags: ["billing"], body: CheckoutBody } }, async (req) => {
    const ctx = tenantCtx(req, "billing.manage");
    return createCheckout(db, deps.cfg, ctx.tenantId, req.body);
  });
  app.post(
    "/billing/checkout/verify",
    { schema: { tags: ["billing"], body: Type.Object({ orderId: Type.String({ maxLength: 64 }), paymentId: Type.String({ maxLength: 64 }), signature: Type.String({ maxLength: 128 }) }) } },
    async (req) => {
      const ctx = tenantCtx(req, "billing.manage");
      return completeCheckout(db, deps.cfg, ctx.tenantId, req.body, ctx.userId);
    },
  );
}
