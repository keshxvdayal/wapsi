import { createHmac } from "node:crypto";
import { Type } from "@sinclair/typebox";
import { constantTimeEqual, withTenant } from "@wapsi/db";
import { tenantCtx } from "../app.js";
import type { AppDeps } from "../deps.js";
import { AppError } from "../errors.js";
import { cancelAtPeriodEnd, changePlan, currentPlan } from "../modules/billing.js";
import { exportAll } from "../modules/export.js";
import { dashboardSummary, liabilityReport } from "../modules/reports.js";
import type { App } from "./types.js";

export async function reportRoutes(app: App, deps: AppDeps) {
  const db = deps.db;

  app.get("/dashboard", { schema: { tags: ["reports"], querystring: Type.Object({ days: Type.Integer({ minimum: 1, maximum: 365, default: 30 }) }) } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, (tx) => dashboardSummary(tx, req.query.days));
  });

  app.get("/liability", { schema: { tags: ["reports"] } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, async (tx) => ({ programs: await liabilityReport(tx) }));
  });

  /** One-click export of everything, on every plan, forever. */
  app.get("/export", { schema: { tags: ["reports"] }, config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = tenantCtx(req, "export");
    const zip = await withTenant(db, ctx.tenantId, (tx) => exportAll(tx, ctx.tenantId, ctx.userId));
    const date = new Date().toISOString().slice(0, 10);
    return reply
      .header("Content-Type", "application/zip")
      .header("Content-Disposition", `attachment; filename="wapsi-export-${date}.zip"`)
      .send(Buffer.from(zip));
  });

  app.get("/audit-log", { schema: { tags: ["reports"], querystring: Type.Object({ limit: Type.Integer({ minimum: 1, maximum: 500, default: 100 }) }) } }, async (req) => {
    const ctx = tenantCtx(req, "team.manage");
    return withTenant(db, ctx.tenantId, async (tx) => ({
      items: (await tx.query("select id, actor_user_id, actor_api_key_id, action, entity, entity_id, data, created_at from audit_logs order by created_at desc limit $1", [req.query.limit])).rows,
    }));
  });

  // ---------- billing ----------
  app.get("/billing", { schema: { tags: ["billing"] } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, async (tx) => ({
      subscription: await currentPlan(tx),
      invoices: (await tx.query("select id, number, issued_at, subtotal_paise, cgst_paise, sgst_paise, igst_paise, total_paise, status from invoices order by issued_at desc")).rows,
    }));
  });

  app.post(
    "/billing/change",
    {
      schema: {
        tags: ["billing"],
        body: Type.Object({
          planCode: Type.String(),
          interval: Type.Union([Type.Literal("month"), Type.Literal("year")]),
          outlets: Type.Integer({ minimum: 1, maximum: 10000, default: 1 }),
          gstin: Type.Optional(Type.String({ maxLength: 15 })),
        }),
      },
    },
    async (req) => {
      const ctx = tenantCtx(req, "billing.manage");
      return changePlan(db, deps.cfg, ctx.tenantId, req.body, ctx.userId);
    },
  );

  app.post("/billing/cancel", { schema: { tags: ["billing"], body: Type.Object({ cancel: Type.Boolean() }) } }, async (req) => {
    const ctx = tenantCtx(req, "billing.manage");
    return withTenant(db, ctx.tenantId, (tx) => cancelAtPeriodEnd(tx, ctx.tenantId, req.body.cancel, ctx.userId));
  });

  app.get("/billing/invoices/:number", { schema: { tags: ["billing"], params: Type.Object({ number: Type.String() }) } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, async (tx) => {
      const inv = await tx.query("select * from invoices where number = $1", [decodeURIComponent(req.params.number)]);
      const org = await tx.query("select name, legal_name, gstin, state_code from organizations where id = $1", [ctx.tenantId]);
      if (!inv.rows[0]) throw new AppError(404, "not_found", "Invoice not found");
      return { invoice: inv.rows[0], customer: org.rows[0], supplier: { stateCode: deps.cfg.supplierStateCode, sac: deps.cfg.gstSac } };
    });
  });

  /**
   * Razorpay webhook: HMAC-SHA256 of the raw body with the webhook secret (X-Razorpay-Signature).
   * Phase 1 verifies and records; mapping subscription.charged → invoice is wired once live
   * Razorpay plan IDs exist (ASSUMPTIONS Q5).
   */
  app.post("/webhooks/razorpay", { schema: { hide: true } }, async (req, reply) => {
    const secret = deps.cfg.razorpay.webhookSecret;
    if (!secret) return reply.status(501).send({ error: { code: "not_configured", message: "Razorpay isn't configured" } });
    const expected = createHmac("sha256", secret).update(req.rawBody ?? "").digest("hex");
    if (!constantTimeEqual(expected, String(req.headers["x-razorpay-signature"] ?? ""))) return reply.status(401).send({ error: { code: "bad_signature", message: "Invalid signature" } });
    req.log.info({ event: (req.body as { event?: string }).event }, "razorpay event");
    return { ok: true };
  });
}
