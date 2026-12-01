import { Type } from "@sinclair/typebox";
import { encryptPII, lookupHash, withTenant } from "@wapsi/db";
import { checkTemplateCategory, classifyInbound, parseMetaWebhook, verifyMetaSignature } from "@wapsi/messaging";
import { tenantCtx } from "../app.js";
import type { AppDeps } from "../deps.js";
import { AppError, conflict } from "../errors.js";
import * as sys from "../db/system.js";
import { audit } from "../lib/audit.js";
import { requireFeature } from "../modules/billing.js";
import { applyStatus, approveCampaign, campaignReport, createCampaign, estimateAudience } from "../modules/campaigns.js";
import { recordConsent } from "../modules/guests.js";
import { JOURNEY_KINDS, listJourneys, upsertJourney, type JourneyKind } from "../modules/journeys.js";
import { TEMPLATE_LIBRARY, createTemplate, getTemplateRow, listTemplates, markTemplateStatus } from "../modules/templates.js";
import type { App } from "./types.js";
import { IdParams, Uuid } from "./types.js";

const AudienceSchema = Type.Object({
  lastVisitDaysMin: Type.Optional(Type.Integer({ minimum: 0, maximum: 3650 })),
  lastVisitDaysMax: Type.Optional(Type.Integer({ minimum: 1, maximum: 3650 })),
  minVisits: Type.Optional(Type.Integer({ minimum: 0 })),
  maxVisits: Type.Optional(Type.Integer({ minimum: 0 })),
  outletId: Type.Optional(Uuid),
  segment: Type.Optional(Type.String({ pattern: "^[a-z_]{2,30}$" })),
});

async function graph(deps: AppDeps, path: string, init: RequestInit & { token?: string } = {}) {
  const res = await fetch(`https://graph.facebook.com/${deps.cfg.meta.graphVersion}/${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}) },
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new AppError(502, "meta_error", (body.error as { message?: string })?.message ?? `Meta API error ${res.status}`);
  return body;
}

export async function messagingRoutes(app: App, deps: AppDeps) {
  const db = deps.db;

  // ---------- templates ----------
  app.get("/templates", { schema: { tags: ["messaging"] } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, async (tx) => ({ templates: await listTemplates(tx), library: TEMPLATE_LIBRARY }));
  });

  app.post("/templates/check", { schema: { tags: ["messaging"], body: Type.Object({ body: Type.String(), category: Type.Union([Type.Literal("marketing"), Type.Literal("utility")]) }) } }, async (req) =>
    checkTemplateCategory(req.body.body, req.body.category),
  );

  app.post(
    "/templates",
    {
      schema: {
        tags: ["messaging"],
        body: Type.Object({
          name: Type.String({ maxLength: 64 }),
          language: Type.Union([Type.Literal("en"), Type.Literal("hi")]),
          category: Type.Union([Type.Literal("marketing"), Type.Literal("utility")]),
          body: Type.String({ minLength: 1, maxLength: 1024 }),
        }),
      },
    },
    async (req) => {
      const ctx = tenantCtx(req, "templates.write");
      return withTenant(db, ctx.tenantId, (tx) => createTemplate(tx, ctx.tenantId, req.body, ctx.userId));
    },
  );

  /** Submit for WhatsApp approval. Demo (fake) numbers auto-approve; real numbers go to Meta. */
  app.post("/templates/:id/submit", { schema: { tags: ["messaging"], params: IdParams } }, async (req) => {
    const ctx = tenantCtx(req, "templates.write");
    return withTenant(db, ctx.tenantId, async (tx) => {
      const t = await getTemplateRow(tx, req.params.id);
      const wa = await tx.query<{ provider: string; waba_id: string | null; access_token_enc: string | null }>("select provider, waba_id, access_token_enc from whatsapp_accounts where status = 'connected'");
      const acc = wa.rows[0];
      if (!acc) throw conflict("whatsapp_not_connected", "Connect your WhatsApp number first");
      if (acc.provider === "fake") {
        await markTemplateStatus(tx, t.id, "approved", `fake_${t.name}`, null);
        return { status: "approved", note: "Demo number: approved instantly. Real numbers go through Meta review." };
      }
      const { decryptPII } = await import("@wapsi/db");
      const example = Array.from({ length: t.variable_count }, (_, i) => (i === 0 ? "Asha" : i === 1 ? "Your Café" : "sample"));
      const res = await graph(deps, `${acc.waba_id}/message_templates`, {
        method: "POST",
        token: decryptPII(acc.access_token_enc!),
        body: JSON.stringify({
          name: t.name,
          language: t.language,
          category: t.category.toUpperCase(),
          components: [{ type: "BODY", text: t.body, ...(example.length ? { example: { body_text: [example] } } : {}) }],
        }),
      });
      await markTemplateStatus(tx, t.id, "submitted", String(res.id ?? ""), null);
      return { status: "submitted" };
    });
  });

  // ---------- campaigns ----------
  app.post(
    "/campaigns/estimate",
    { schema: { tags: ["campaigns"], body: Type.Object({ templateId: Uuid, audience: AudienceSchema, holdoutBps: Type.Optional(Type.Integer({ minimum: 0, maximum: 5000 })) }) } },
    async (req) => {
      const ctx = tenantCtx(req, "campaigns.write");
      return withTenant(db, ctx.tenantId, async (tx) => {
        await requireFeature(tx, "campaigns");
        return estimateAudience(tx, ctx.tenantId, req.body);
      });
    },
  );

  app.post(
    "/campaigns",
    {
      schema: {
        tags: ["campaigns"],
        body: Type.Object({
          name: Type.String({ minLength: 1, maxLength: 120 }),
          templateId: Uuid,
          audience: AudienceSchema,
          holdoutBps: Type.Optional(Type.Integer({ minimum: 0, maximum: 5000 })),
          variables: Type.Optional(Type.Array(Type.String({ maxLength: 200 }), { maxItems: 10 })),
        }),
      },
    },
    async (req) => {
      const ctx = tenantCtx(req, "campaigns.write");
      return withTenant(db, ctx.tenantId, async (tx) => {
        await requireFeature(tx, "campaigns");
        return createCampaign(tx, ctx.tenantId, req.body, ctx.userId);
      });
    },
  );

  app.get("/campaigns", { schema: { tags: ["campaigns"] } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, async (tx) => ({
      campaigns: (await tx.query("select id, name, status, holdout_bps, spent_micro, estimate, created_at, started_at, finished_at from campaigns order by created_at desc limit 100")).rows,
    }));
  });

  /** Owner approval. Nothing is ever sent without this explicit step. */
  app.post("/campaigns/:id/approve", { schema: { tags: ["campaigns"], params: IdParams } }, async (req) => {
    const ctx = tenantCtx(req, "campaigns.approve");
    const res = await withTenant(db, ctx.tenantId, async (tx) => {
      await requireFeature(tx, "campaigns");
      return approveCampaign(tx, ctx.tenantId, req.params.id, ctx.userId);
    });
    await deps.enqueueCampaign(ctx.tenantId, req.params.id);
    return res;
  });

  app.post("/campaigns/:id/cancel", { schema: { tags: ["campaigns"], params: IdParams } }, async (req) => {
    const ctx = tenantCtx(req, "campaigns.approve");
    return withTenant(db, ctx.tenantId, async (tx) => {
      const r = await tx.query("update campaigns set status = 'cancelled', finished_at = now() where id = $1 and status in ('draft','queued','sending')", [req.params.id]);
      if (!r.rowCount) throw conflict("not_cancellable", "This campaign has already finished");
      await tx.query("update campaign_recipients set status = 'skipped_budget', suppression_reason = 'cancelled' where campaign_id = $1 and status = 'queued'", [req.params.id]);
      await audit(tx, ctx.tenantId, { actorUserId: ctx.userId, action: "campaign.cancel", entity: "campaign", entityId: req.params.id });
      return { cancelled: true };
    });
  });

  app.get("/campaigns/:id/report", { schema: { tags: ["campaigns"], params: IdParams } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, (tx) => campaignReport(tx, req.params.id));
  });

  // ---------- journeys ----------
  app.get("/journeys", { schema: { tags: ["journeys"] } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, async (tx) => ({ journeys: await listJourneys(tx), kinds: JOURNEY_KINDS }));
  });

  app.put(
    "/journeys/:kind",
    { schema: { tags: ["journeys"], params: Type.Object({ kind: Type.String() }), body: Type.Object({ templateId: Type.Union([Uuid, Type.Null()]), enabled: Type.Boolean(), config: Type.Optional(Type.Record(Type.String(), Type.Unknown())) }) } },
    async (req) => {
      const ctx = tenantCtx(req, "campaigns.approve");
      return withTenant(db, ctx.tenantId, async (tx) => {
        await requireFeature(tx, "journeys");
        return upsertJourney(tx, ctx.tenantId, req.params.kind as JourneyKind, req.body, ctx.userId);
      });
    },
  );

  // ---------- WhatsApp connection (owner-owned number) ----------
  app.get("/whatsapp", { schema: { tags: ["messaging"] } }, async (req) => {
    const ctx = tenantCtx(req, "reports.read");
    return withTenant(db, ctx.tenantId, async (tx) => {
      const r = await tx.query("select id, provider, waba_id, phone_number_id, display_number, status, quality_rating, messaging_limit, created_at from whatsapp_accounts order by created_at desc");
      return {
        accounts: r.rows,
        embeddedSignupConfigured: Boolean(deps.cfg.meta.appId && deps.cfg.meta.appSecret && deps.cfg.meta.configId),
        // Public identifiers for the browser-side Embedded Signup flow (not secrets).
        appId: deps.cfg.meta.appId,
        configId: deps.cfg.meta.configId ?? null,
        graphVersion: deps.cfg.meta.graphVersion,
      };
    });
  });

  /** Demo mode: a sandbox number that never contacts Meta. Clearly labelled in the UI. */
  app.post("/whatsapp/connect-demo", { schema: { tags: ["messaging"] } }, async (req) => {
    const ctx = tenantCtx(req, "settings.write");
    return withTenant(db, ctx.tenantId, async (tx) => {
      await tx.query("update whatsapp_accounts set status = 'disconnected' where status = 'connected'");
      const r = await tx.query("insert into whatsapp_accounts (tenant_id, provider, display_number) values ($1, 'fake', 'Demo sandbox') returning id", [ctx.tenantId]);
      await audit(tx, ctx.tenantId, { actorUserId: ctx.userId, action: "whatsapp.connect_demo", entity: "whatsapp_account", entityId: r.rows[0].id });
      return { connected: true, provider: "fake" };
    });
  });

  /**
   * Meta Embedded Signup completion: exchange the code for a business token, subscribe our app to
   * the restaurant's WABA. The WABA and number remain the restaurant's (disconnect any time).
   * NOTE: not yet exercised against Meta; requires an approved Tech Provider app (ASSUMPTIONS Q4).
   */
  app.post(
    "/whatsapp/connect",
    { schema: { tags: ["messaging"], body: Type.Object({ code: Type.String(), wabaId: Type.String(), phoneNumberId: Type.String(), displayNumber: Type.Optional(Type.String()) }) } },
    async (req) => {
      const ctx = tenantCtx(req, "settings.write");
      const { appId, appSecret } = deps.cfg.meta;
      if (!appId || !appSecret) throw new AppError(501, "not_configured", "WhatsApp Embedded Signup isn't configured on this server yet");
      const tok = await graph(deps, `oauth/access_token?client_id=${encodeURIComponent(appId)}&client_secret=${encodeURIComponent(appSecret)}&code=${encodeURIComponent(req.body.code)}`);
      const accessToken = String(tok.access_token ?? "");
      if (!accessToken) throw new AppError(502, "meta_error", "Meta didn't return an access token");
      await graph(deps, `${req.body.wabaId}/subscribed_apps`, { method: "POST", token: accessToken });
      return withTenant(db, ctx.tenantId, async (tx) => {
        await tx.query("update whatsapp_accounts set status = 'disconnected' where status = 'connected'");
        const r = await tx.query(
          "insert into whatsapp_accounts (tenant_id, provider, waba_id, phone_number_id, display_number, access_token_enc) values ($1,'meta_cloud',$2,$3,$4,$5) returning id",
          [ctx.tenantId, req.body.wabaId, req.body.phoneNumberId, req.body.displayNumber ?? null, encryptPII(accessToken)],
        );
        await audit(tx, ctx.tenantId, { actorUserId: ctx.userId, action: "whatsapp.connect", entity: "whatsapp_account", entityId: r.rows[0].id });
        return { connected: true, provider: "meta_cloud" };
      });
    },
  );

  app.post("/whatsapp/disconnect", { schema: { tags: ["messaging"] } }, async (req) => {
    const ctx = tenantCtx(req, "settings.write");
    return withTenant(db, ctx.tenantId, async (tx) => {
      await tx.query("update whatsapp_accounts set status = 'disconnected', access_token_enc = null where status = 'connected'");
      await audit(tx, ctx.tenantId, { actorUserId: ctx.userId, action: "whatsapp.disconnect", entity: "whatsapp_account" });
      return { disconnected: true, note: "Your WhatsApp number and templates stay in your own Meta Business account." };
    });
  });

  // ---------- Meta webhook ----------
  app.get("/webhooks/whatsapp", { schema: { hide: true, querystring: Type.Record(Type.String(), Type.String()) } }, async (req, reply) => {
    const q = req.query;
    if (q["hub.mode"] === "subscribe" && deps.cfg.meta.verifyToken && q["hub.verify_token"] === deps.cfg.meta.verifyToken) return reply.type("text/plain").send(q["hub.challenge"]);
    return reply.status(403).send("forbidden");
  });

  app.post("/webhooks/whatsapp", { schema: { hide: true }, config: { rateLimit: { max: 5000, timeWindow: "1 minute" } } }, async (req, reply) => {
    if (!deps.cfg.meta.appSecret || !verifyMetaSignature(req.rawBody ?? "", req.headers["x-hub-signature-256"] as string | undefined, deps.cfg.meta.appSecret))
      return reply.status(401).send({ error: { code: "bad_signature", message: "Invalid signature" } });
    await handleWhatsappEvents(deps, req.body);
    return { ok: true };
  });

  /** Test/demo hook for the fake provider (status + inbound). Disabled in production. */
  if (deps.cfg.exposeDevOtp)
    app.post("/dev/whatsapp-events", { schema: { hide: true } }, async (req) => {
      await handleWhatsappEvents(deps, req.body);
      return { ok: true };
    });
}

export async function handleWhatsappEvents(deps: AppDeps, payload: unknown) {
  const { statuses, inbound } = parseMetaWebhook(payload);
  for (const s of statuses) {
    const tenantId = await sys.findTenantForMessage(deps.db, s.providerMessageId);
    if (!tenantId) continue;
    await withTenant(deps.db, tenantId, (tx) => applyStatus(tx, tenantId, { providerMessageId: s.providerMessageId, status: s.status, at: s.at, billable: s.billable, raw: s }));
  }
  for (const m of inbound) {
    const intent = classifyInbound(m.text);
    if (intent === "other") continue;
    const acc = await sys.findWhatsappAccountByPhoneNumberId(deps.db, m.phoneNumberId);
    if (!acc) continue;
    await withTenant(deps.db, acc.tenant_id, async (tx) => {
      const g = await tx.query<{ id: string }>("select id from guests where phone_hash = $1", [lookupHash(m.from)]);
      if (!g.rows[0]) return;
      const granted = intent === "opt_in";
      // STOP revokes all WhatsApp messaging (marketing and transactional) immediately; START restores both.
      await recordConsent(tx, acc.tenant_id, g.rows[0].id, "whatsapp", "marketing", granted, "whatsapp_reply", null);
      await recordConsent(tx, acc.tenant_id, g.rows[0].id, "whatsapp", "transactional", granted, "whatsapp_reply", null);
      await audit(tx, acc.tenant_id, { action: granted ? "consent.opt_in_reply" : "consent.opt_out_reply", entity: "guest", entityId: g.rows[0].id });
    });
  }
}

