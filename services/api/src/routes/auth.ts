import { Type } from "@sinclair/typebox";
import { toE164 } from "@wapsi/config";
import { encryptPII, lookupHash, numericOtp, randomToken, sha256 } from "@wapsi/db";
import { SESSION_COOKIE } from "../app.js";
import type { AppDeps } from "../deps.js";
import { AppError, badRequest, forbidden, unauthorized } from "../errors.js";
import * as sys from "../db/system.js";
import type { App } from "./types.js";

const Target = Type.Object({
  email: Type.Optional(Type.String({ format: "email", maxLength: 200 })),
  phone: Type.Optional(Type.String({ maxLength: 20 })),
});

function normaliseTarget(b: { email?: string; phone?: string }): { kind: "email" | "phone"; value: string } {
  if (b.email) return { kind: "email", value: b.email.trim().toLowerCase() };
  if (b.phone) {
    const p = toE164(b.phone);
    if (!p) throw badRequest("invalid_phone", "Enter a valid mobile number");
    return { kind: "phone", value: p };
  }
  throw badRequest("missing_target", "Enter your email or mobile number");
}

export async function authRoutes(app: App, deps: AppDeps) {
  const authLimit = { config: { rateLimit: { max: deps.cfg.rateLimit.authPerMinute, timeWindow: "1 minute" } } };

  app.post("/auth/otp/request", { ...authLimit, schema: { tags: ["auth"], body: Target } }, async (req) => {
    const t = normaliseTarget(req.body);
    const targetHash = lookupHash(`${t.kind}:${t.value}`);
    if ((await sys.countRecentOtps(deps.db, targetHash, 15)) >= 5) throw new AppError(429, "rate_limited", "Too many codes requested. Try again in 15 minutes.");
    const code = numericOtp();
    await sys.createOtp(deps.db, targetHash, sha256(code));
    await deps.notifier.sendLoginOtp(t.value, code);
    const showCode = deps.cfg.exposeDevOtp || deps.cfg.demoLoginTargets.includes(t.value);
    return { sent: true, ...(showCode ? { devCode: code } : {}) };
  });

  app.post(
    "/auth/otp/verify",
    { ...authLimit, schema: { tags: ["auth"], body: Type.Intersect([Target, Type.Object({ code: Type.String({ pattern: "^\\d{6}$" }) })]) } },
    async (req, reply) => {
      const t = normaliseTarget(req.body);
      const ok = await sys.consumeOtp(deps.db, lookupHash(`${t.kind}:${t.value}`), sha256(req.body.code));
      if (!ok) throw unauthorized("That code is wrong or has expired");
      const user = await deps.db.connect().then(async (c) => {
        try {
          return await sys.upsertUser(c, t.kind === "email" ? { email: t.value } : { phoneHash: lookupHash(t.value), phoneEnc: encryptPII(t.value) });
        } finally {
          c.release();
        }
      });
      const memberships = await sys.membershipsForUser(deps.db, user.id);
      const token = randomToken();
      await sys.createSession(deps.db, user.id, sha256(token), memberships[0]?.tenant_id ?? null);
      reply.setCookie(SESSION_COOKIE, token, { httpOnly: true, secure: deps.cfg.cookieSecure, sameSite: "lax", path: "/", maxAge: 30 * 86400 });
      return { user: { id: user.id, name: user.name, locale: user.locale }, memberships };
    },
  );

  app.post("/auth/logout", { schema: { tags: ["auth"] } }, async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await sys.revokeSession(deps.db, sha256(token));
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/me", { schema: { tags: ["auth"] } }, async (req) => {
    const a = req.auth;
    if (!a || a.kind !== "user") throw unauthorized();
    return { userId: a.userId, tenantId: a.tenantId, role: a.role, outletId: a.outletId, memberships: await sys.membershipsForUser(deps.db, a.userId) };
  });

  app.post("/auth/switch", { schema: { tags: ["auth"], body: Type.Object({ tenantId: Type.String({ format: "uuid" }) }) } }, async (req) => {
    const a = req.auth;
    if (!a || a.kind !== "user") throw unauthorized();
    const m = (await sys.membershipsForUser(deps.db, a.userId)).find((x) => x.tenant_id === req.body.tenantId);
    if (!m) throw forbidden("You're not a member of that restaurant");
    await sys.setSessionTenant(deps.db, a.sessionId, m.tenant_id);
    return { tenantId: m.tenant_id, role: m.role };
  });
}
