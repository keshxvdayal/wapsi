import { webBase } from "../lib/web-url.js";
import { Type } from "@sinclair/typebox";
import { toE164 } from "@wapsi/config";
import { signToken, verifyToken, withTenant } from "@wapsi/db";
import { formatINR } from "@wapsi/loyalty-engine";
import type { AppDeps } from "../deps.js";
import { badRequest, notFound } from "../errors.js";
import * as sys from "../db/system.js";
import { guestBalance } from "../modules/ledger.js";
import { currentConsent, recordConsent, upsertGuest, CONSENT_NOTICE_VERSION } from "../modules/guests.js";
import { liveProgramForBrand } from "../modules/programs.js";
import type { App } from "./types.js";

export function walletToken(secret: string, tenantId: string, guestId: string) {
  return signToken(`wallet:${tenantId}:${guestId}`, secret);
}

export function parsePublicToken(secret: string, token: string, kind: "wallet" | "join" | "feedback"): { tenantId: string; id: string } {
  const v = verifyToken(token, secret);
  const parts = v?.split(":");
  if (!parts || parts[0] !== kind || parts.length !== 3) throw notFound("This link isn't valid");
  return { tenantId: parts[1]!, id: parts[2]! };
}

export async function publicRoutes(app: App, deps: AppDeps) {
  const limit = { config: { rateLimit: { max: deps.cfg.rateLimit.publicPerMinute, timeWindow: "1 minute" } } };

  app.get("/public/plans", { schema: { tags: ["public"] } }, async () => ({ plans: await sys.listPublicPlans(deps.db) }));

  app.get("/public/rate-cards", { schema: { tags: ["public"] } }, async () => {
    const now = Date.now();
    const cards = (await sys.activeRateCards(deps.db)).filter((c) => c.effective_from.getTime() <= now && (!c.effective_to || c.effective_to.getTime() > now));
    return { rateCards: cards.map((c) => ({ country: c.country, category: c.category, rateMicro: c.rate_micro, taxBps: c.tax_bps, effectiveFrom: c.effective_from, source: c.source })) };
  });

  /** Guest wallet: two taps from a WhatsApp link, no app, no login. */
  app.get("/public/wallet/:token", { ...limit, schema: { tags: ["public"], params: Type.Object({ token: Type.String({ maxLength: 300 }) }) } }, async (req) => {
    const { tenantId, id } = parsePublicToken(deps.cfg.tokenSecret, req.params.token, "wallet");
    return withTenant(deps.db, tenantId, async (tx) => {
      const g = await tx.query<{ name: string | null; erased_at: Date | null }>("select name, erased_at from guests where id = $1", [id]);
      if (!g.rows[0] || g.rows[0].erased_at) throw notFound("This link isn't valid");
      const org = await tx.query<{ name: string }>("select name from organizations where id = $1", [tenantId]);
      const brand = await tx.query<{ id: string }>("select id from brands order by created_at limit 1");
      const prog = brand.rows[0] ? await liveProgramForBrand(tx, brand.rows[0].id) : null;
      const balance = prog ? await guestBalance(tx, prog.programId, id) : 0;
      const activity = await tx.query(
        `select t.kind, t.units, t.note, coalesce(b.billed_at, t.created_at) as created_at from ledger_transactions t left join bills b on b.id = t.bill_id
          where t.guest_id = $1 order by coalesce(b.billed_at, t.created_at) desc limit 10`,
        [id],
      );
      let next: { label: string; needed: number; progressPct: number } | null = null;
      if (prog) {
        const r = prog.rules;
        const need = r.kind === "stamp_card" ? r.redemption.stampReward!.stampsRequired : Math.max(1, r.redemption.minUnits);
        next = {
          label: r.kind === "stamp_card" ? r.redemption.stampReward!.rewardName : `${formatINR(need * r.redemption.unitValuePaise)} off`,
          needed: Math.max(0, need - balance),
          progressPct: Math.min(100, Math.round((balance / need) * 100)),
        };
      }
      const ref = await tx.query<{ enabled: boolean; referee_bonus: number; referrer_bonus: number }>("select enabled, referee_bonus, referrer_bonus from referral_settings where tenant_id = $1", [tenantId]);
      const code = await tx.query<{ referral_code: string | null }>("select referral_code from guests where id = $1", [id]);
      const outlet = await tx.query<{ id: string }>("select id from outlets where deleted_at is null order by created_at limit 1");
      const referral =
        ref.rows[0]?.enabled && code.rows[0]?.referral_code && outlet.rows[0]
          ? {
              code: code.rows[0].referral_code,
              url: `${webBase(req, deps.cfg)}/join/${signToken(`join:${tenantId}:${outlet.rows[0].id}`, deps.cfg.tokenSecret)}?ref=${code.rows[0].referral_code}`,
              friendBonus: ref.rows[0].referee_bonus,
              yourBonus: ref.rows[0].referrer_bonus,
            }
          : null;
      return {
        referral,
        restaurant: org.rows[0]?.name ?? "",
        firstName: (g.rows[0].name ?? "").split(" ")[0] || null,
        unit: prog ? (prog.rules.kind === "stamp_card" ? "stamps" : prog.rules.kind === "cashback" ? "paise" : "points") : null,
        balance,
        balanceValuePaise: prog ? balance * prog.rules.redemption.unitValuePaise : 0,
        next,
        activity: activity.rows,
        marketingConsent: (await currentConsent(tx, id, "whatsapp", "marketing")) === "granted",
      };
    });
  });

  app.post(
    "/public/wallet/:token/consent",
    { ...limit, schema: { tags: ["public"], params: Type.Object({ token: Type.String({ maxLength: 300 }) }), body: Type.Object({ whatsappMarketing: Type.Boolean() }) } },
    async (req) => {
      const { tenantId, id } = parsePublicToken(deps.cfg.tokenSecret, req.params.token, "wallet");
      await withTenant(deps.db, tenantId, (tx) => recordConsent(tx, tenantId, id, "whatsapp", "marketing", req.body.whatsappMarketing, "guest_wallet", null));
      return { ok: true };
    },
  );

  app.get("/public/join/:token", { ...limit, schema: { tags: ["public"], params: Type.Object({ token: Type.String({ maxLength: 300 }) }) } }, async (req) => {
    const { tenantId, id: outletId } = parsePublicToken(deps.cfg.tokenSecret, req.params.token, "join");
    return withTenant(deps.db, tenantId, async (tx) => {
      const o = await tx.query<{ name: string; brand_id: string }>("select name, brand_id from outlets where id = $1 and deleted_at is null", [outletId]);
      if (!o.rows[0]) throw notFound("This link isn't valid");
      const org = await tx.query<{ name: string }>("select name from organizations where id = $1", [tenantId]);
      const prog = await liveProgramForBrand(tx, o.rows[0].brand_id);
      return {
        restaurant: org.rows[0]?.name ?? "",
        outlet: o.rows[0].name,
        signupBonus: prog?.rules.bonuses.signup ?? 0,
        noticeVersion: CONSENT_NOTICE_VERSION,
        notice:
          "We'll use your number to keep track of your rewards and send you updates about them on WhatsApp. If you tick the box, we'll also send occasional offers. Reply STOP anytime. You can ask us to delete your data.",
      };
    });
  });

  /** Table / bill QR self-enrolment with explicit consent. */
  app.post(
    "/public/join/:token",
    {
      ...limit,
      schema: {
        tags: ["public"],
        params: Type.Object({ token: Type.String({ maxLength: 300 }) }),
        body: Type.Object({
          phone: Type.String({ maxLength: 20 }),
          name: Type.Optional(Type.String({ maxLength: 120 })),
          birthday: Type.Optional(Type.String({ pattern: "^(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$" })),
          acceptRewardsMessages: Type.Literal(true),
          marketing: Type.Boolean(),
          ref: Type.Optional(Type.String({ pattern: "^[A-Za-z0-9]{4,12}$" })),
        }),
      },
    },
    async (req) => {
      const { tenantId, id: outletId } = parsePublicToken(deps.cfg.tokenSecret, req.params.token, "join");
      const phone = toE164(req.body.phone);
      if (!phone) throw badRequest("invalid_phone", "Enter a valid mobile number");
      return withTenant(deps.db, tenantId, async (tx) => {
        const o = await tx.query<{ brand_id: string }>("select brand_id from outlets where id = $1", [outletId]);
        if (!o.rows[0]) throw notFound("This link isn't valid");
        const r = await upsertGuest(tx, tenantId, {
          phone,
          name: req.body.name,
          birthday: req.body.birthday,
          source: "qr",
          consent: { whatsappTransactional: true, whatsappMarketing: req.body.marketing },
          brandId: o.rows[0].brand_id,
          outletId,
          referralCode: req.body.ref ?? null,
        });
        return { joined: true, bonus: r.bonus, walletUrl: `${webBase(req, deps.cfg)}/w/${walletToken(deps.cfg.tokenSecret, tenantId, r.guest.id)}` };
      });
    },
  );
}
