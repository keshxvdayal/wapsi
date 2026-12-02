import { webBase } from "../lib/web-url.js";
import { Type } from "@sinclair/typebox";
import { toE164 } from "@wapsi/config";
import { signToken, withTenant } from "@wapsi/db";
import { tenantCtx } from "../app.js";
import type { AppDeps } from "../deps.js";
import { badRequest, notFound } from "../errors.js";
import * as sys from "../db/system.js";
import { audit } from "../lib/audit.js";
import * as analytics from "../modules/analytics.js";
import { reviewHeldBill } from "../modules/bills.js";
import { FEEDBACK_TAGS, feedbackSummary, listFeedback, resolveFeedback, submitFeedback } from "../modules/feedback.js";
import { referralOverview, updateReferralSettings } from "../modules/referrals.js";
import { parsePublicToken } from "./public.js";
import type { App } from "./types.js";
import { IdParams, Uuid } from "./types.js";

const Days = Type.Object({ days: Type.Integer({ minimum: 1, maximum: 365, default: 30 }), outletId: Type.Optional(Uuid) });

export async function growthRoutes(app: App, deps: AppDeps) {
  const db = deps.db;

  // ---------- analytics ----------
  app.get("/analytics/overview", { schema: { tags: ["analytics"], querystring: Days } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, (tx) => analytics.overview(tx, req.query.days, req.query.outletId ?? null));
  });

  app.get("/analytics/insights", { schema: { tags: ["analytics"], querystring: Days } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, async (tx) => ({
      busyHours: await analytics.busyHours(tx, req.query.days),
      visitFrequency: await analytics.visitFrequency(tx),
      cohorts: await analytics.cohorts(tx, 6),
      topItems: await analytics.topItems(tx, req.query.days),
    }));
  });

  app.get("/analytics/outlets", { schema: { tags: ["analytics"], querystring: Days } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, async (tx) => ({ outlets: await analytics.outletComparison(tx, req.query.days) }));
  });

  app.get("/analytics/staff", { schema: { tags: ["analytics"], querystring: Days } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    const rows = await withTenant(db, ctx.tenantId, (tx) => analytics.staffLeaderboard(tx, req.query.days));
    const team = await sys.teamForTenant(db, ctx.tenantId);
    return {
      staff: rows.map((r) => {
        const m = team.find((t) => t.user_id === r.user_id);
        return { ...r, name: m?.name || m?.email || "Former staff", role: m?.role ?? null };
      }),
    };
  });

  app.get("/analytics/activity", { schema: { tags: ["analytics"] } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, async (tx) => ({ items: await analytics.activityFeed(tx, 15) }));
  });

  app.get("/segments", { schema: { tags: ["analytics"] } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, async (tx) => ({ segments: await analytics.segmentSummary(tx) }));
  });

  // ---------- held bills ----------
  app.post("/bills/:id/review", { schema: { tags: ["bills"], params: IdParams, body: Type.Object({ decision: Type.Union([Type.Literal("release"), Type.Literal("reject")]) }) } }, async (req) => {
    const ctx = tenantCtx(req, "ledger.adjust");
    return withTenant(db, ctx.tenantId, (tx) => reviewHeldBill(tx, ctx.tenantId, req.params.id, req.body.decision, ctx.userId));
  });

  // ---------- outlets ----------
  app.put(
    "/outlets/:id",
    {
      schema: {
        tags: ["setup"],
        params: IdParams,
        body: Type.Object({
          name: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
          city: Type.Optional(Type.String({ maxLength: 80 })),
          address: Type.Optional(Type.String({ maxLength: 300 })),
          googleReviewUrl: Type.Optional(Type.Union([Type.String({ maxLength: 500, pattern: "^https://" }), Type.Literal("")])),
        }),
      },
    },
    async (req) => {
      const ctx = tenantCtx(req, "settings.write");
      const b = req.body;
      return withTenant(db, ctx.tenantId, async (tx) => {
        const r = await tx.query(
          `update outlets set name = coalesce($2, name), city = coalesce($3, city), address = coalesce($4, address),
             google_review_url = case when $5::text is null then google_review_url when $5 = '' then null else $5 end
           where id = $1 and deleted_at is null returning id, name, city, address, google_review_url`,
          [req.params.id, b.name, b.city, b.address, b.googleReviewUrl ?? null],
        );
        if (!r.rows[0]) throw notFound("Outlet not found");
        await audit(tx, ctx.tenantId, { actorUserId: ctx.userId, action: "outlet.update", entity: "outlet", entityId: req.params.id });
        return r.rows[0];
      });
    },
  );

  app.get("/outlets/:id/links", { schema: { tags: ["setup"], params: IdParams } }, async (req) => {
    const ctx = tenantCtx(req, "guests.write");
    const outlet = await withTenant(db, ctx.tenantId, async (tx) => (await tx.query("select id, name, google_review_url from outlets where id = $1", [req.params.id])).rows[0]);
    if (!outlet) throw notFound("Outlet not found");
    const s = deps.cfg.tokenSecret;
    return {
      outlet,
      joinUrl: `${webBase(req, deps.cfg)}/join/${signToken(`join:${ctx.tenantId}:${req.params.id}`, s)}`,
      feedbackUrl: `${webBase(req, deps.cfg)}/f/${signToken(`feedback:${ctx.tenantId}:${req.params.id}`, s)}`,
    };
  });

  // ---------- feedback ----------
  app.get(
    "/feedback",
    { schema: { tags: ["feedback"], querystring: Type.Object({ status: Type.Optional(Type.Union([Type.Literal("open"), Type.Literal("resolved")])), maxRating: Type.Optional(Type.Integer({ minimum: 1, maximum: 5 })), outletId: Type.Optional(Uuid), limit: Type.Integer({ minimum: 1, maximum: 200, default: 50 }) }) } },
    async (req) => {
      const ctx = tenantCtx(req, "reports.read");
      return withTenant(db, ctx.tenantId, async (tx) => ({ items: await listFeedback(tx, req.query) }));
    },
  );

  app.get("/feedback/summary", { schema: { tags: ["feedback"], querystring: Type.Object({ days: Type.Integer({ minimum: 1, maximum: 365, default: 30 }) }) } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, (tx) => feedbackSummary(tx, req.query.days));
  });

  app.post("/feedback/:id/resolve", { schema: { tags: ["feedback"], params: IdParams, body: Type.Object({ note: Type.String({ minLength: 2, maxLength: 1000 }) }) } }, async (req) => {
    const ctx = tenantCtx(req, "guests.write");
    await withTenant(db, ctx.tenantId, (tx) => resolveFeedback(tx, ctx.tenantId, req.params.id, req.body.note, ctx.userId));
    return { resolved: true };
  });

  const limit = { config: { rateLimit: { max: deps.cfg.rateLimit.publicPerMinute, timeWindow: "1 minute" } } };
  const TokenParams = Type.Object({ token: Type.String({ maxLength: 300 }) });

  app.get("/public/feedback/:token", { ...limit, schema: { tags: ["public"], params: TokenParams } }, async (req) => {
    const { tenantId, id } = parsePublicToken(deps.cfg.tokenSecret, req.params.token, "feedback");
    return withTenant(db, tenantId, async (tx) => {
      const o = await tx.query<{ name: string }>("select name from outlets where id = $1 and deleted_at is null", [id]);
      const org = await tx.query<{ name: string }>("select name from organizations where id = $1", [tenantId]);
      if (!o.rows[0]) throw notFound("This link isn't valid");
      return { restaurant: org.rows[0]?.name ?? "", outlet: o.rows[0].name, tags: FEEDBACK_TAGS };
    });
  });

  app.post(
    "/public/feedback/:token",
    {
      ...limit,
      schema: {
        tags: ["public"],
        params: TokenParams,
        body: Type.Object({
          rating: Type.Integer({ minimum: 1, maximum: 5 }),
          comment: Type.Optional(Type.String({ maxLength: 2000 })),
          tags: Type.Optional(Type.Array(Type.String({ maxLength: 40 }), { maxItems: 6 })),
          phone: Type.Optional(Type.String({ maxLength: 20 })),
        }),
      },
    },
    async (req) => {
      const { tenantId, id } = parsePublicToken(deps.cfg.tokenSecret, req.params.token, "feedback");
      const phone = req.body.phone ? toE164(req.body.phone) : null;
      if (req.body.phone && !phone) throw badRequest("invalid_phone", "Enter a valid mobile number or leave it blank");
      return withTenant(db, tenantId, (tx) => submitFeedback(tx, tenantId, { outletId: id, rating: req.body.rating, comment: req.body.comment, tags: req.body.tags, phone, channel: "qr" }));
    },
  );

  // ---------- referrals ----------
  app.get("/referrals", { schema: { tags: ["referrals"] } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, (tx) => referralOverview(tx, ctx.tenantId));
  });

  app.put(
    "/referrals/settings",
    {
      schema: {
        tags: ["referrals"],
        body: Type.Object({
          enabled: Type.Optional(Type.Boolean()),
          referrer_bonus: Type.Optional(Type.Integer({ minimum: 0, maximum: 100000 })),
          referee_bonus: Type.Optional(Type.Integer({ minimum: 0, maximum: 100000 })),
          monthly_cap_per_referrer: Type.Optional(Type.Integer({ minimum: 0, maximum: 100 })),
          min_first_bill_paise: Type.Optional(Type.Integer({ minimum: 0 })),
        }),
      },
    },
    async (req) => {
      const ctx = tenantCtx(req, "programs.write");
      return withTenant(db, ctx.tenantId, (tx) => updateReferralSettings(tx, ctx.tenantId, req.body, ctx.userId));
    },
  );
}
