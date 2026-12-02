import { webBase } from "../lib/web-url.js";
import { Type } from "@sinclair/typebox";
import { encryptPII, lookupHash, randomToken, sha256, signToken, withTenant } from "@wapsi/db";
import { listAdapters } from "@wapsi/pos-adapters";
import type { AppDeps } from "../deps.js";
import { tenantCtx } from "../app.js";
import { badRequest, notFound, unauthorized } from "../errors.js";
import * as sys from "../db/system.js";
import { audit } from "../lib/audit.js";
import { requireFeature, requireOutletCapacity } from "../modules/billing.js";
import { getSettings } from "../modules/spend.js";
import type { App } from "./types.js";
import { IdParams, Uuid } from "./types.js";
import { toE164 } from "@wapsi/config";

export async function orgRoutes(app: App, deps: AppDeps) {
  // ---------- signup: create restaurant ----------
  app.post(
    "/orgs",
    {
      schema: {
        tags: ["setup"],
        body: Type.Object({
          name: Type.String({ minLength: 1, maxLength: 120 }),
          brandName: Type.Optional(Type.String({ maxLength: 120 })),
          outletName: Type.Optional(Type.String({ maxLength: 120 })),
          city: Type.Optional(Type.String({ maxLength: 80 })),
          stateCode: Type.Optional(Type.String({ pattern: "^\\d{2}$" })),
        }),
      },
    },
    async (req) => {
      const a = req.auth;
      if (!a || a.kind !== "user") throw unauthorized();
      const b = req.body;
      const res = await sys.createOrganization(deps.db, {
        userId: a.userId,
        name: b.name,
        brandName: b.brandName ?? b.name,
        outletName: b.outletName ?? b.name,
        city: b.city ?? "",
        stateCode: b.stateCode ?? null,
        freePlanCode: "free",
      });
      await sys.setSessionTenant(deps.db, a.sessionId, res.tenantId);
      await withTenant(deps.db, res.tenantId, (tx) => audit(tx, res.tenantId, { actorUserId: a.userId, action: "org.create", entity: "organization", entityId: res.tenantId }));
      return res;
    },
  );

  app.get("/org", { schema: { tags: ["setup"] } }, async (req) => {
    const ctx = tenantCtx(req, null);
    return withTenant(deps.db, ctx.tenantId, async (tx) => {
      const org = await tx.query("select id, name, legal_name, gstin, state_code, locale, created_at from organizations where id = $1", [ctx.tenantId]);
      const brands = await tx.query("select id, name from brands order by created_at");
      const outlets = await tx.query("select id, brand_id, name, city, state_code, created_at from outlets where deleted_at is null order by created_at");
      return { org: org.rows[0], brands: brands.rows, outlets: outlets.rows, role: ctx.role };
    });
  });

  app.post(
    "/outlets",
    { schema: { tags: ["setup"], body: Type.Object({ brandId: Uuid, name: Type.String({ minLength: 1, maxLength: 120 }), city: Type.Optional(Type.String()), stateCode: Type.Optional(Type.String({ pattern: "^\\d{2}$" })) }) } },
    async (req) => {
      const ctx = tenantCtx(req, "settings.write");
      return withTenant(deps.db, ctx.tenantId, async (tx) => {
        await requireOutletCapacity(tx);
        const r = await tx.query("insert into outlets (tenant_id, brand_id, name, city, state_code) values ($1,$2,$3,$4,$5) returning *", [
          ctx.tenantId,
          req.body.brandId,
          req.body.name,
          req.body.city ?? "",
          req.body.stateCode ?? null,
        ]);
        await audit(tx, ctx.tenantId, { actorUserId: ctx.userId, action: "outlet.create", entity: "outlet", entityId: r.rows[0].id });
        return r.rows[0];
      });
    },
  );

  /** QR link for table/bill stickers: guests self-enrol and give consent. */
  app.get("/outlets/:id/qr", { schema: { tags: ["setup"], params: IdParams } }, async (req) => {
    const ctx = tenantCtx(req, "guests.write");
    await withTenant(deps.db, ctx.tenantId, async (tx) => {
      if (!(await tx.query("select 1 from outlets where id = $1", [req.params.id])).rowCount) throw notFound("Outlet not found");
    });
    const token = signToken(`join:${ctx.tenantId}:${req.params.id}`, deps.cfg.tokenSecret);
    return { url: `${webBase(req, deps.cfg)}/join/${token}`, token };
  });

  // ---------- team ----------
  app.get("/team", { schema: { tags: ["setup"] } }, async (req) => {
    const ctx = tenantCtx(req, "team.manage");
    return { members: await sys.teamForTenant(deps.db, ctx.tenantId) };
  });

  app.post(
    "/team",
    {
      schema: {
        tags: ["setup"],
        body: Type.Object({
          email: Type.Optional(Type.String({ format: "email" })),
          phone: Type.Optional(Type.String()),
          role: Type.Union(["brand_manager", "outlet_manager", "cashier", "analyst", "partner"].map((r) => Type.Literal(r))),
          outletId: Type.Optional(Uuid),
        }),
      },
    },
    async (req) => {
      const ctx = tenantCtx(req, "team.manage");
      const b = req.body;
      if ((b.role === "cashier" || b.role === "outlet_manager") && !b.outletId) throw badRequest("outlet_required", "Choose the outlet this person works at");
      const phone = b.phone ? toE164(b.phone) : null;
      if (!b.email && !phone) throw badRequest("missing_target", "Enter an email or a valid mobile number");
      const c = await deps.db.connect();
      let userId: string;
      try {
        userId = (await sys.upsertUser(c, b.email ? { email: b.email.toLowerCase() } : { phoneHash: lookupHash(phone!), phoneEnc: encryptPII(phone!) })).id;
      } finally {
        c.release();
      }
      await sys.addMembership(deps.db, ctx.tenantId, userId, b.role, b.outletId ?? null);
      await withTenant(deps.db, ctx.tenantId, (tx) =>
        audit(tx, ctx.tenantId, { actorUserId: ctx.userId, action: "team.role_change", entity: "membership", entityId: userId, data: { role: b.role, outletId: b.outletId ?? null } }),
      );
      return { userId, role: b.role };
    },
  );

  // ---------- messaging settings ----------
  app.get("/settings/messaging", { schema: { tags: ["setup"] } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(deps.db, ctx.tenantId, (tx) => getSettings(tx, ctx.tenantId));
  });

  app.put(
    "/settings/messaging",
    {
      schema: {
        tags: ["setup"],
        body: Type.Object({
          monthlyCapMicro: Type.Optional(Type.Integer({ minimum: 0 })),
          quietStartMinute: Type.Optional(Type.Integer({ minimum: 0, maximum: 1439 })),
          quietEndMinute: Type.Optional(Type.Integer({ minimum: 0, maximum: 1439 })),
          frequencyCap: Type.Optional(Type.Integer({ minimum: 0, maximum: 20 })),
          frequencyWindowDays: Type.Optional(Type.Integer({ minimum: 1, maximum: 30 })),
          holdoutBps: Type.Optional(Type.Integer({ minimum: 0, maximum: 5000 })),
          attributionDays: Type.Optional(Type.Integer({ minimum: 1, maximum: 90 })),
        }),
      },
    },
    async (req) => {
      const ctx = tenantCtx(req, "settings.write");
      const b = req.body;
      return withTenant(deps.db, ctx.tenantId, async (tx) => {
        await getSettings(tx, ctx.tenantId, true);
        await tx.query(
          `update messaging_settings set monthly_cap_micro = coalesce($2, monthly_cap_micro), quiet_start_minute = coalesce($3, quiet_start_minute),
             quiet_end_minute = coalesce($4, quiet_end_minute), frequency_cap = coalesce($5, frequency_cap),
             frequency_window_days = coalesce($6, frequency_window_days), holdout_bps = coalesce($7, holdout_bps),
             attribution_days = coalesce($8, attribution_days), updated_at = now() where tenant_id = $1`,
          [ctx.tenantId, b.monthlyCapMicro, b.quietStartMinute, b.quietEndMinute, b.frequencyCap, b.frequencyWindowDays, b.holdoutBps, b.attributionDays],
        );
        await audit(tx, ctx.tenantId, { actorUserId: ctx.userId, action: "settings.messaging", entity: "messaging_settings", data: b });
        return getSettings(tx, ctx.tenantId);
      });
    },
  );

  // ---------- integrations & API keys ----------
  app.get("/integrations", { schema: { tags: ["integrations"] } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(deps.db, ctx.tenantId, async (tx) => {
      const r = await tx.query(
        `select i.id, i.outlet_id, o.name as outlet_name, i.source, i.status, i.last_bill_at, i.bills_received, i.error_count, i.last_error, i.last_error_at, i.created_at
           from integrations i join outlets o on o.id = i.outlet_id order by i.created_at`,
      );
      const stale = (d: Date | null) => !d || Date.now() - new Date(d).getTime() > 24 * 3600_000;
      return {
        adapters: listAdapters(),
        integrations: r.rows.map((i) => ({ ...i, health: i.error_count > 0 && i.last_error_at && (!i.last_bill_at || i.last_error_at > i.last_bill_at) ? "error" : stale(i.last_bill_at) ? "quiet" : "ok" })),
      };
    });
  });

  app.post("/integrations", { schema: { tags: ["integrations"], body: Type.Object({ outletId: Uuid, source: Type.String({ minLength: 1 }) }) } }, async (req) => {
    const ctx = tenantCtx(req, "integrations.write");
    const adapter = listAdapters().find((a) => a.source === req.body.source);
    if (!adapter) throw badRequest("unknown_source", "Unknown POS");
    if (adapter.provisional && !(await sys.isFlagEnabled(deps.db, `adapter.${adapter.source}`, ctx.tenantId)))
      throw badRequest("adapter_not_available", `The ${adapter.source} integration is waiting on official partner documentation. Use CSV upload or the counter screen meanwhile.`);
    const secret = randomToken(24);
    return withTenant(deps.db, ctx.tenantId, async (tx) => {
      const r = await tx.query<{ id: string }>("insert into integrations (tenant_id, outlet_id, source, secret_enc) values ($1,$2,$3,$4) returning id", [
        ctx.tenantId,
        req.body.outletId,
        req.body.source,
        encryptPII(secret),
      ]);
      await audit(tx, ctx.tenantId, { actorUserId: ctx.userId, action: "integration.create", entity: "integration", entityId: r.rows[0]!.id });
      return { id: r.rows[0]!.id, webhookUrl: `/v1/ingest/${r.rows[0]!.id}`, signingSecret: secret, note: "Copy the signing secret now; it isn't shown again." };
    });
  });

  app.post("/api-keys", { schema: { tags: ["integrations"], body: Type.Object({ outletId: Uuid, name: Type.String({ minLength: 1, maxLength: 80 }) }) } }, async (req) => {
    const ctx = tenantCtx(req, "integrations.write");
    return withTenant(deps.db, ctx.tenantId, async (tx) => {
      await requireFeature(tx, "apiAccess");
      const prefix = randomToken(6).replace(/[-_]/g, "x");
      const key = `wk_${prefix}_${randomToken(24)}`;
      const r = await tx.query<{ id: string }>("insert into api_keys (tenant_id, outlet_id, name, prefix, key_hash, created_by) values ($1,$2,$3,$4,$5,$6) returning id", [
        ctx.tenantId,
        req.body.outletId,
        req.body.name,
        prefix,
        sha256(key),
        ctx.userId,
      ]);
      await audit(tx, ctx.tenantId, { actorUserId: ctx.userId, action: "api_key.create", entity: "api_key", entityId: r.rows[0]!.id });
      return { id: r.rows[0]!.id, key, note: "Copy this key now; it isn't shown again." };
    });
  });

  app.delete("/api-keys/:id", { schema: { tags: ["integrations"], params: IdParams } }, async (req) => {
    const ctx = tenantCtx(req, "integrations.write");
    return withTenant(deps.db, ctx.tenantId, async (tx) => {
      const r = await tx.query("update api_keys set revoked_at = now() where id = $1 and revoked_at is null", [req.params.id]);
      if (!r.rowCount) throw notFound("API key not found");
      await audit(tx, ctx.tenantId, { actorUserId: ctx.userId, action: "api_key.revoke", entity: "api_key", entityId: req.params.id });
      return { revoked: true };
    });
  });
}
