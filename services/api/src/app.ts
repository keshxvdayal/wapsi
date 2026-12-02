import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import client from "prom-client";
import { constantTimeEqual, sha256 } from "@wapsi/db";
import { LedgerError } from "@wapsi/loyalty-engine";
import { AppError, forbidden, mapPgError, unauthorized } from "./errors.js";
import { findApiKey, findSession } from "./db/system.js";
import { can, type Permission, type Role } from "./lib/roles.js";
import type { AppDeps } from "./deps.js";
import { authRoutes } from "./routes/auth.js";
import { orgRoutes } from "./routes/org.js";
import { loyaltyRoutes } from "./routes/loyalty.js";
import { messagingRoutes } from "./routes/messaging.js";
import { ingestRoutes } from "./routes/ingest.js";
import { reportRoutes } from "./routes/reports.js";
import { publicRoutes } from "./routes/public.js";
import { growthRoutes } from "./routes/growth.js";
import { commerceRoutes } from "./routes/commerce.js";
import { claimRoutes } from "./routes/claims.js";

export type Auth =
  | { kind: "user"; userId: string; sessionId: string; tenantId: string | null; role: Role | null; outletId: string | null; isStaffAdmin: boolean }
  | { kind: "api_key"; apiKeyId: string; tenantId: string; outletId: string };

declare module "fastify" {
  interface FastifyRequest {
    auth: Auth | null;
    rawBody?: string;
  }
}

export const SESSION_COOKIE = "wapsi_session";

export interface TenantCtx {
  tenantId: string;
  userId: string | null;
  apiKeyId: string | null;
  role: Role | null;
  /** Set when the actor is restricted to one outlet (outlet-scoped staff, or an API key) */
  outletId: string | null;
}

/** Resolve the tenant for this request and enforce a permission. API keys only pass when `allowApiKey`. */
export function tenantCtx(req: FastifyRequest, perm: Permission | null, opts: { allowApiKey?: boolean } = {}): TenantCtx {
  const a = req.auth;
  if (!a) throw unauthorized();
  if (a.kind === "api_key") {
    if (!opts.allowApiKey) throw forbidden("API keys can't use this endpoint");
    return { tenantId: a.tenantId, userId: null, apiKeyId: a.apiKeyId, role: null, outletId: a.outletId };
  }
  if (!a.tenantId || !a.role) throw forbidden("Choose or create a restaurant first");
  if (perm && !can(a.role, perm)) throw forbidden();
  return { tenantId: a.tenantId, userId: a.userId, apiKeyId: null, role: a.role, outletId: a.outletId };
}

export function assertOutletAccess(ctx: TenantCtx, outletId: string) {
  if (ctx.outletId && ctx.outletId !== outletId) throw forbidden("You can only act for your own outlet");
}

const httpDuration = new client.Histogram({
  name: "http_request_duration_seconds",
  help: "HTTP request duration",
  labelNames: ["method", "route", "status"],
  buckets: [0.01, 0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2, 5],
});
let defaultMetrics = false;

export async function buildApp(deps: AppDeps, opts: { logger?: boolean; docs?: boolean } = {}): Promise<FastifyInstance> {
  if (!defaultMetrics) {
    client.collectDefaultMetrics();
    defaultMetrics = true;
  }
  const app = Fastify({
    logger: opts.logger ?? false,
    bodyLimit: 10 * 1024 * 1024,
    routerOptions: { maxParamLength: 400 }, // signed wallet/QR tokens are longer than the default of 100
    trustProxy: true,
    genReqId: () => crypto.randomUUID(),
    ajv: { customOptions: { removeAdditional: false, coerceTypes: "array", useDefaults: true } },
  }).withTypeProvider<TypeBoxTypeProvider>();

  // Keep the raw body: webhook signatures are computed over the exact bytes received.
  app.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
    req.rawBody = body as string;
    if (!body) return done(null, {});
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(new AppError(400, "invalid_json", "Body is not valid JSON"), undefined);
    }
  });
  app.addContentTypeParser(["text/csv", "text/plain"], { parseAs: "string" }, (req, body, done) => {
    req.rawBody = body as string;
    done(null, body);
  });

  await app.register(cookie);
  // Runs after auth (preHandler) so a chain's POS server behind one IP is limited per tenant, not per IP.
  await app.register(rateLimit, {
    hook: "preHandler",
    timeWindow: "1 minute",
    keyGenerator: (req) => (req.auth?.tenantId ? `t:${req.auth.tenantId}` : `ip:${req.ip}`),
    max: (_req, key) => (key.startsWith("t:") ? deps.cfg.rateLimit.perTenant : deps.cfg.rateLimit.perIp),
  });
  await app.register(swagger, {
    openapi: {
      info: { title: "Wapsi API", version: "1.0.0", description: "Restaurant loyalty & growth platform. Money in paise; message costs in micro-INR." },
      servers: [{ url: "/" }],
      components: {
        securitySchemes: {
          session: { type: "apiKey", in: "cookie", name: SESSION_COOKIE },
          apiKey: { type: "http", scheme: "bearer", description: "Outlet API key: wk_<prefix>_<secret>" },
        },
      },
    },
  });
  // Interactive docs serve static files from node_modules; skipped when embedded in a serverless function.
  if (opts.docs !== false) await app.register(swaggerUi, { routePrefix: "/docs" });

  app.decorateRequest("auth", null);
  app.addHook("onRequest", async (req) => {
    req.auth = null;
    const bearer = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7).trim() : null;
    if (bearer?.startsWith("wk_")) {
      const [, prefix] = bearer.split("_");
      const key = prefix ? await findApiKey(deps.db, prefix) : null;
      if (!key || !constantTimeEqual(key.key_hash, sha256(bearer))) throw unauthorized("Invalid API key");
      req.auth = { kind: "api_key", apiKeyId: key.id, tenantId: key.tenant_id, outletId: key.outlet_id };
      return;
    }
    const token = req.cookies[SESSION_COOKIE];
    if (token) {
      const s = await findSession(deps.db, sha256(token));
      if (s)
        req.auth = {
          kind: "user",
          userId: s.user_id,
          sessionId: s.session_id,
          tenantId: s.role ? s.tenant_id : null,
          role: (s.role as Role) ?? null,
          outletId: s.outlet_id,
          isStaffAdmin: s.is_staff_admin,
        };
    }
  });

  app.addHook("onResponse", async (req, reply) => {
    httpDuration.labels(req.method, req.routeOptions.url ?? "unknown", String(reply.statusCode)).observe(reply.elapsedTime / 1000);
  });

  app.setErrorHandler((err, req, reply) => {
    const mapped = err instanceof AppError ? err : mapPgError(err);
    if (mapped) return reply.status(mapped.status).send({ error: { code: mapped.code, message: mapped.message, details: mapped.details } });
    if (err instanceof LedgerError) return reply.status(409).send({ error: { code: err.code, message: err.message } });
    const e = err as { validation?: unknown; statusCode?: number; message: string; code?: string };
    if (e.validation) return reply.status(400).send({ error: { code: "validation", message: e.message, details: e.validation } });
    if (e.statusCode === 429) return reply.status(429).send({ error: { code: "rate_limited", message: "Too many requests. Try again shortly." } });
    if (e.statusCode && e.statusCode < 500) return reply.status(e.statusCode).send({ error: { code: e.code ?? "bad_request", message: e.message } });
    req.log.error({ err }, "unhandled error");
    return reply.status(500).send({ error: { code: "internal", message: "Something went wrong on our side. It's been logged." } });
  });

  app.get("/healthz", { schema: { hide: true } }, async () => ({ ok: true }));
  app.get("/readyz", { schema: { hide: true } }, async (_req, reply) => {
    try {
      await deps.db.query("select 1");
      return { ok: true };
    } catch {
      return reply.status(503).send({ ok: false });
    }
  });
  app.get("/metrics", { schema: { hide: true } }, async (_req, reply) => reply.type(client.register.contentType).send(await client.register.metrics()));

  await app.register(async (v1) => {
    await authRoutes(v1, deps);
    await orgRoutes(v1, deps);
    await loyaltyRoutes(v1, deps);
    await messagingRoutes(v1, deps);
    await ingestRoutes(v1, deps);
    await reportRoutes(v1, deps);
    await publicRoutes(v1, deps);
    await growthRoutes(v1, deps);
    await commerceRoutes(v1, deps);
    await claimRoutes(v1, deps);
  }, { prefix: "/v1" });

  return app;
}
