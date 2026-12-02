import { webBase } from "../lib/web-url.js";
import { Type } from "@sinclair/typebox";
import { toE164 } from "@wapsi/config";
import { withTenant } from "@wapsi/db";
import { PROGRAM_TEMPLATES, simulate, validateRules, earnEntries, redeemEntries, type ProgramRules } from "@wapsi/loyalty-engine";
import type { NormalizedBill } from "@wapsi/pos-adapters";
import { assertOutletAccess, tenantCtx } from "../app.js";
import type { AppDeps } from "../deps.js";
import { badRequest, notFound } from "../errors.js";
import { audit } from "../lib/audit.js";
import { ingestBill, refundBill } from "../modules/bills.js";
import { eraseGuest, guestProfile, listGuests, presentGuest, recordConsent, upsertGuest } from "../modules/guests.js";
import { guestAccount, postTransaction, systemAccount } from "../modules/ledger.js";
import * as programs from "../modules/programs.js";
import { confirmRedemption, requestRedemption, reverseRedemption } from "../modules/redemptions.js";
import { exportGuest } from "../modules/export.js";
import type { App } from "./types.js";
import { walletToken } from "./public.js";
import { IdParams, MonthDay, Paise, Phone, Uuid } from "./types.js";

const Consent = Type.Object({ whatsappMarketing: Type.Boolean(), whatsappTransactional: Type.Boolean() });

function phoneOrThrow(p: string): string {
  const e = toE164(p);
  if (!e) throw badRequest("invalid_phone", "Enter a valid mobile number");
  return e;
}

export async function loyaltyRoutes(app: App, deps: AppDeps) {
  const db = deps.db;

  // ---------- programs ----------
  app.get("/program-templates", { schema: { tags: ["loyalty"] } }, async () => ({ templates: PROGRAM_TEMPLATES }));

  app.post("/programs/simulate", { schema: { tags: ["loyalty"], body: Type.Object({ rules: Type.Unknown(), billPaise: Paise, balanceBefore: Type.Optional(Type.Integer({ minimum: 0 })) }) } }, async (req) => {
    const v = validateRules(req.body.rules);
    if (!v.ok) throw badRequest("invalid_rules", "Some rules need fixing", v.issues);
    return simulate(v.rules, { billPaise: req.body.billPaise, balanceBefore: req.body.balanceBefore });
  });

  app.get("/programs", { schema: { tags: ["loyalty"] } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, async (tx) => ({ programs: await programs.listPrograms(tx) }));
  });

  app.get("/programs/:id", { schema: { tags: ["loyalty"], params: IdParams } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, async (tx) => {
      const p = await programs.getProgram(tx, req.params.id);
      const versions = await tx.query("select id, version, effective_from, published_at from program_versions where program_id = $1 order by version desc", [p.id]);
      return { program: p, versions: versions.rows };
    });
  });

  app.post(
    "/programs",
    { schema: { tags: ["loyalty"], body: Type.Object({ brandId: Uuid, templateId: Type.String(), name: Type.Optional(Type.String({ maxLength: 120 })) }) } },
    async (req) => {
      const ctx = tenantCtx(req, "programs.write");
      return withTenant(db, ctx.tenantId, (tx) => programs.createProgram(tx, ctx.tenantId, req.body as { brandId: string; templateId: never; name?: string }, ctx.userId));
    },
  );

  app.put("/programs/:id", { schema: { tags: ["loyalty"], params: IdParams, body: Type.Object({ name: Type.Optional(Type.String()), rules: Type.Optional(Type.Unknown()) }) } }, async (req) => {
    const ctx = tenantCtx(req, "programs.write");
    return withTenant(db, ctx.tenantId, (tx) => programs.updateDraft(tx, ctx.tenantId, req.params.id, req.body, ctx.userId));
  });

  app.post(
    "/programs/:id/publish",
    { schema: { tags: ["loyalty"], params: IdParams, body: Type.Object({ effectiveFrom: Type.Optional(Type.String({ format: "date-time" })) }) } },
    async (req) => {
      const ctx = tenantCtx(req, "programs.write");
      return withTenant(db, ctx.tenantId, (tx) =>
        programs.publishProgram(tx, ctx.tenantId, req.params.id, req.body.effectiveFrom ? new Date(req.body.effectiveFrom) : null, ctx.userId),
      );
    },
  );

  app.post("/programs/:id/status", { schema: { tags: ["loyalty"], params: IdParams, body: Type.Object({ status: Type.Union([Type.Literal("live"), Type.Literal("paused")]) }) } }, async (req) => {
    const ctx = tenantCtx(req, "programs.write");
    await withTenant(db, ctx.tenantId, (tx) => programs.setProgramStatus(tx, ctx.tenantId, req.params.id, req.body.status, ctx.userId));
    return { status: req.body.status };
  });

  // ---------- guests ----------
  app.get(
    "/guests",
    {
      schema: {
        tags: ["guests"],
        querystring: Type.Object({
          search: Type.Optional(Type.String({ maxLength: 80 })),
          phone: Type.Optional(Type.String({ maxLength: 20 })),
          cursor: Type.Optional(Type.String()),
          lapsedDays: Type.Optional(Type.Integer({ minimum: 1, maximum: 3650 })),
          segment: Type.Optional(Type.String({ pattern: "^[a-z_]{2,30}$" })),
          limit: Type.Integer({ minimum: 1, maximum: 200, default: 50 }),
        }),
      },
    },
    async (req) => {
      const ctx = tenantCtx(req, "guests.read", { allowApiKey: true });
      const phone = req.query.phone ? phoneOrThrow(req.query.phone) : undefined;
      return withTenant(db, ctx.tenantId, async (tx) => {
        const r = await listGuests(tx, { ...req.query, phone });
        return { items: r.items.map((g) => ({ ...presentGuest(g, { revealPhone: false }), segment: g.segment })), nextCursor: r.nextCursor };
      });
    },
  );

  /** Counter lookup by phone: is this guest a member, and what's their balance? */
  app.get("/guests/lookup", { schema: { tags: ["guests"], querystring: Type.Object({ phone: Phone, outletId: Uuid }) } }, async (req) => {
    const ctx = tenantCtx(req, "guests.write", { allowApiKey: true });
    assertOutletAccess(ctx, req.query.outletId);
    const phone = phoneOrThrow(req.query.phone);
    return withTenant(db, ctx.tenantId, async (tx) => {
      const { findGuestByPhone } = await import("../modules/guests.js");
      const g = await findGuestByPhone(tx, phone);
      if (!g) return { found: false };
      const brand = await tx.query<{ brand_id: string }>("select brand_id from outlets where id = $1", [req.query.outletId]);
      const p = await guestProfile(tx, g.id, brand.rows[0]?.brand_id ?? null, false);
      const { activeMembership } = await import("../modules/memberships.js");
      const m = await activeMembership(tx, g.id);
      const rewards = await tx.query("select id, name, emoji, cost_units, value_paise from reward_items where active order by cost_units");
      return {
        found: true,
        guest: p.guest,
        balance: p.balance,
        unit: p.unit,
        consents: p.consents,
        segment: p.rfm?.segment ?? null,
        membership: m ? { name: m.name, endsAt: m.ends_at, discountBps: m.discount_bps, multiplierBps: m.points_multiplier_bps, perks: m.perks } : null,
        rewards: rewards.rows,
      };
    });
  });

  app.post(
    "/guests",
    {
      schema: {
        tags: ["guests"],
        body: Type.Object({
          phone: Phone,
          name: Type.Optional(Type.String({ maxLength: 120 })),
          email: Type.Optional(Type.String({ format: "email" })),
          birthday: Type.Optional(MonthDay),
          anniversary: Type.Optional(MonthDay),
          outletId: Uuid,
          consent: Consent,
        }),
      },
    },
    async (req) => {
      const ctx = tenantCtx(req, "guests.write", { allowApiKey: true });
      assertOutletAccess(ctx, req.body.outletId);
      const b = req.body;
      return withTenant(db, ctx.tenantId, async (tx) => {
        const brand = await tx.query<{ brand_id: string }>("select brand_id from outlets where id = $1", [b.outletId]);
        if (!brand.rows[0]) throw notFound("Outlet not found");
        const r = await upsertGuest(tx, ctx.tenantId, {
          phone: phoneOrThrow(b.phone),
          name: b.name,
          email: b.email,
          birthday: b.birthday,
          anniversary: b.anniversary,
          source: ctx.apiKeyId ? "api" : "staff",
          consent: b.consent,
          capturedBy: ctx.userId,
          brandId: brand.rows[0].brand_id,
        });
        return { guest: presentGuest(r.guest, { revealPhone: false }), created: r.created, bonus: r.bonus };
      });
    },
  );

  app.get("/guests/:id", { schema: { tags: ["guests"], params: IdParams, querystring: Type.Object({ brandId: Type.Optional(Uuid) }) } }, async (req) => {
    const ctx = tenantCtx(req, "guests.read");
    return withTenant(db, ctx.tenantId, async (tx) => {
      const brandId = req.query.brandId ?? (await tx.query<{ id: string }>("select id from brands order by created_at limit 1")).rows[0]?.id ?? null;
      const p = await guestProfile(tx, req.params.id, brandId, ctx.role === "owner" || ctx.role === "brand_manager");
      return { ...p, walletUrl: p.guest.erased ? null : `${webBase(req, deps.cfg)}/w/${walletToken(deps.cfg.tokenSecret, ctx.tenantId, req.params.id)}` };
    });
  });

  app.post("/guests/:id/consent", { schema: { tags: ["guests"], params: IdParams, body: Consent } }, async (req) => {
    const ctx = tenantCtx(req, "guests.write");
    return withTenant(db, ctx.tenantId, async (tx) => {
      await recordConsent(tx, ctx.tenantId, req.params.id, "whatsapp", "marketing", req.body.whatsappMarketing, "staff", ctx.userId);
      await recordConsent(tx, ctx.tenantId, req.params.id, "whatsapp", "transactional", req.body.whatsappTransactional, "staff", ctx.userId);
      return { ok: true };
    });
  });

  app.get("/guests/:id/export", { schema: { tags: ["guests"], params: IdParams } }, async (req) => {
    const ctx = tenantCtx(req, "export");
    return withTenant(db, ctx.tenantId, (tx) => exportGuest(tx, ctx.tenantId, req.params.id, ctx.userId));
  });

  app.delete("/guests/:id", { schema: { tags: ["guests"], params: IdParams } }, async (req) => {
    const ctx = tenantCtx(req, "guests.erase");
    await withTenant(db, ctx.tenantId, (tx) => eraseGuest(tx, ctx.tenantId, req.params.id, ctx.userId));
    return { erased: true };
  });

  // ---------- bills ----------
  /** Counter flow and public API. Idempotency-Key header (or externalId) makes retries safe. */
  app.post(
    "/bills",
    {
      schema: {
        tags: ["bills"],
        headers: Type.Object({ "idempotency-key": Type.Optional(Type.String({ minLength: 8, maxLength: 128 })) }),
        body: Type.Object({
          outletId: Uuid,
          phone: Type.Optional(Phone),
          name: Type.Optional(Type.String({ maxLength: 120 })),
          totalPaise: Paise,
          taxPaise: Type.Optional(Paise),
          externalId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
          billedAt: Type.Optional(Type.String({ format: "date-time" })),
          birthday: Type.Optional(MonthDay),
          consent: Type.Optional(Consent),
          referralCode: Type.Optional(Type.String({ pattern: "^[A-Za-z0-9]{4,12}$" })),
          items: Type.Optional(
            Type.Array(
              Type.Object({ name: Type.String(), category: Type.Optional(Type.String()), quantity: Type.Optional(Type.Number({ minimum: 0 })), amountPaise: Paise, discounted: Type.Optional(Type.Boolean()) }),
              { maxItems: 500 },
            ),
          ),
        }),
      },
    },
    async (req) => {
      const ctx = tenantCtx(req, "bills.write", { allowApiKey: true });
      const b = req.body;
      assertOutletAccess(ctx, b.outletId);
      const externalId = b.externalId ?? req.headers["idempotency-key"];
      if (!externalId) throw badRequest("idempotency_required", "Send an Idempotency-Key header or externalId so retries can't double-credit");
      const bill: NormalizedBill = {
        externalId,
        outletRef: null,
        billedAt: b.billedAt ? new Date(b.billedAt) : new Date(),
        status: "paid",
        channel: "dine_in",
        totalPaise: b.totalPaise,
        taxPaise: b.taxPaise ?? 0,
        deliveryPaise: 0,
        serviceChargePaise: 0,
        discountPaise: 0,
        guest: { phone: b.phone ? phoneOrThrow(b.phone) : null, name: b.name ?? null, email: null },
        items: (b.items ?? []).map((i) => ({ name: i.name, category: i.category ?? null, quantity: i.quantity ?? 1, amountPaise: i.amountPaise, discounted: i.discounted ?? false })),
      };
      return withTenant(db, ctx.tenantId, (tx) =>
        ingestBill(tx, { tenantId: ctx.tenantId, outletId: b.outletId, source: ctx.apiKeyId ? "api" : "counter", actorUserId: ctx.userId, actorApiKeyId: ctx.apiKeyId, consent: b.consent ?? null, birthday: b.birthday ?? null, referralCode: b.referralCode ?? null }, bill),
      );
    },
  );

  app.get(
    "/bills",
    {
      schema: {
        tags: ["bills"],
        querystring: Type.Object({
          held: Type.Optional(Type.Boolean()),
          outletId: Type.Optional(Uuid),
          status: Type.Optional(Type.Union([Type.Literal("paid"), Type.Literal("refunded"), Type.Literal("cancelled")])),
          before: Type.Optional(Type.String({ format: "date-time" })),
          limit: Type.Integer({ minimum: 1, maximum: 200, default: 50 }),
        }),
      },
    },
    async (req) => {
      const ctx = tenantCtx(req, "reports.read");
      const q = req.query;
      const where: string[] = [];
      const params: unknown[] = [];
      const p = (v: unknown) => (params.push(v), `$${params.length}`);
      if (q.held) where.push("b.hold_reason is not null and b.review_status is null");
      if (q.outletId) where.push(`b.outlet_id = ${p(q.outletId)}`);
      if (q.status) where.push(`b.status = ${p(q.status)}`);
      if (q.before) where.push(`b.billed_at < ${p(q.before)}`);
      return withTenant(db, ctx.tenantId, async (tx) => {
        const r = await tx.query(
          `select b.id, b.outlet_id, o.name as outlet_name, b.guest_id, g.name as guest_name, g.phone_last4, b.source, b.external_id, b.status, b.billed_at,
                  b.total_paise, b.eligible_paise, b.hold_reason, b.review_status,
                  coalesce((select sum(t.units) from ledger_transactions t where t.bill_id = b.id), 0)::int as points
             from bills b join outlets o on o.id = b.outlet_id left join guests g on g.id = b.guest_id
            ${where.length ? `where ${where.join(" and ")}` : ""} order by b.billed_at desc limit ${p(q.limit)}`,
          params,
        );
        const held = await tx.query<{ n: number }>("select count(*)::int as n from bills where hold_reason is not null and review_status is null");
        return { items: r.rows, heldCount: held.rows[0]!.n };
      });
    },
  );

  app.post("/bills/:id/refund", { schema: { tags: ["bills"], params: IdParams, body: Type.Object({ status: Type.Union([Type.Literal("refunded"), Type.Literal("cancelled")]) }) } }, async (req) => {
    const ctx = tenantCtx(req, "bills.refund");
    return withTenant(db, ctx.tenantId, (tx) => refundBill(tx, ctx.tenantId, req.params.id, req.body.status, ctx.userId));
  });

  // ---------- redemptions ----------
  app.post(
    "/redemptions",
    { schema: { tags: ["redemptions"], body: Type.Object({ guestId: Uuid, outletId: Uuid, billTotalPaise: Paise, units: Type.Integer({ minimum: 0 }), rewardItemId: Type.Optional(Uuid) }) } },
    async (req) => {
      const ctx = tenantCtx(req, "redeem");
      assertOutletAccess(ctx, req.body.outletId);
      const res = await withTenant(db, ctx.tenantId, (tx) =>
        requestRedemption(tx, { tenantId: ctx.tenantId, ...req.body, actorUserId: ctx.userId }, (guestId, code) => deps.notifier.sendRedemptionOtp(ctx.tenantId, guestId, code)),
      );
      return { ...res, devOtp: deps.cfg.exposeDevOtp || deps.cfg.demoLoginTargets.length > 0 ? res.devOtp : undefined };
    },
  );

  app.post("/redemptions/:id/confirm", { schema: { tags: ["redemptions"], params: IdParams, body: Type.Object({ otp: Type.String({ pattern: "^\\d{6}$" }) }) } }, async (req, reply) => {
    const ctx = tenantCtx(req, "redeem");
    const r = await withTenant(db, ctx.tenantId, (tx) => confirmRedemption(tx, ctx.tenantId, req.params.id, req.body.otp, ctx.userId));
    if (!r.ok) return reply.status(422).send({ error: { code: "otp_mismatch", message: "That code is wrong", details: { attemptsLeft: r.attemptsLeft } } });
    return r;
  });

  app.post("/redemptions/:id/reverse", { schema: { tags: ["redemptions"], params: IdParams } }, async (req) => {
    const ctx = tenantCtx(req, "ledger.adjust");
    return withTenant(db, ctx.tenantId, (tx) => reverseRedemption(tx, ctx.tenantId, req.params.id, ctx.userId));
  });

  /** Manual adjustment: manager-only, reason required, fully audited. */
  app.post(
    "/guests/:id/adjust",
    { schema: { tags: ["loyalty"], params: IdParams, body: Type.Object({ programId: Uuid, units: Type.Integer({ minimum: -1_000_000, maximum: 1_000_000 }), reason: Type.String({ minLength: 5, maxLength: 300 }), idempotencyKey: Type.String({ minLength: 8, maxLength: 128 }) }) } },
    async (req) => {
      const ctx = tenantCtx(req, "ledger.adjust");
      const b = req.body;
      if (b.units === 0) throw badRequest("zero_adjustment", "Enter a non-zero amount");
      return withTenant(db, ctx.tenantId, async (tx) => {
        const g = await guestAccount(tx, ctx.tenantId, b.programId, req.params.id);
        const adj = await systemAccount(tx, ctx.tenantId, b.programId, "adjustment");
        const res = await postTransaction(tx, {
          tenantId: ctx.tenantId,
          programId: b.programId,
          kind: "adjust",
          idempotencyKey: `adjust:${b.idempotencyKey}`,
          entries: b.units > 0 ? earnEntries(g, adj, b.units) : redeemEntries(g, adj, -b.units),
          units: b.units,
          guestId: req.params.id,
          actorUserId: ctx.userId,
          note: b.reason,
        });
        await audit(tx, ctx.tenantId, { actorUserId: ctx.userId, action: "ledger.adjust", entity: "guest", entityId: req.params.id, data: { units: b.units, reason: b.reason } });
        return res;
      });
    },
  );
}

export type { ProgramRules };
