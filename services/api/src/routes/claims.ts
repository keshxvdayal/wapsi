import { webBase } from "../lib/web-url.js";
import { randomBytes } from "node:crypto";
import { Type } from "@sinclair/typebox";
import { toE164 } from "@wapsi/config";
import { signToken, verifyToken, withTenant } from "@wapsi/db";
import { unitKind } from "@wapsi/loyalty-engine";
import { assertOutletAccess, tenantCtx } from "../app.js";
import type { AppDeps } from "../deps.js";
import { AppError, badRequest, notFound } from "../errors.js";
import { ingestBill } from "../modules/bills.js";
import { CONSENT_NOTICE_VERSION, findGuestByPhone } from "../modules/guests.js";
import { activeProgramForOutlet } from "../modules/programs.js";
import { walletToken } from "./public.js";
import { Paise, Uuid, type App } from "./types.js";

/**
 * Scan-to-collect: staff enter the bill at the counter, a QR appears, the guest scans it and the
 * stamp/points land on their card. The QR is a signed claim for ONE bill:
 *  - amount, outlet and staff member are inside the signature (can't be edited),
 *  - it expires after CLAIM_TTL_MS,
 *  - it is single-use: the bill's idempotency key is `claim:<nonce>`, so a second scan can never
 *    credit again (the ledger's own idempotency backs this up).
 */
export const CLAIM_SOURCE = "qr_claim";
export const CLAIM_TTL_MS = 10 * 60_000;
/**
 * DEMO ONLY: a static, reusable QR (no expiry, no single use). Every scan creates a fresh bill,
 * so the fraud velocity rule still holds repeat scans by the same guest. Swap back to the
 * one-time QR before real use.
 */
export const STATIC_NONCE = "static";
const isStatic = (c: Claim) => c.nonce === STATIC_NONCE;

interface Claim {
  tenantId: string;
  outletId: string;
  totalPaise: number;
  nonce: string;
  expiresAt: number;
  userId: string;
}

export function signClaim(secret: string, c: Claim): string {
  return signToken(`claim:${c.tenantId}:${c.outletId}_${c.totalPaise}_${c.nonce}_${c.expiresAt}_${c.userId}`, secret);
}

export function parseClaim(secret: string, token: string): Claim {
  const v = verifyToken(token, secret);
  const parts = v?.split(":");
  if (!parts || parts[0] !== "claim" || parts.length !== 3) throw notFound("This QR code isn't valid");
  const [outletId, total, nonce, exp, userId] = parts[2]!.split("_");
  const totalPaise = Number(total);
  const expiresAt = Number(exp);
  if (!outletId || !nonce || !userId || !Number.isSafeInteger(totalPaise) || !Number.isSafeInteger(expiresAt)) throw notFound("This QR code isn't valid");
  return { tenantId: parts[1]!, outletId, totalPaise, nonce, expiresAt, userId };
}

const externalId = (nonce: string) => `claim:${nonce}`;

export async function claimRoutes(app: App, deps: AppDeps) {
  const db = deps.db;
  const limit = { config: { rateLimit: { max: deps.cfg.rateLimit.publicPerMinute, timeWindow: "1 minute" } } };

  // ---------- staff side (counter) ----------
  app.post("/counter/claims", { schema: { tags: ["bills"], body: Type.Object({ outletId: Uuid, totalPaise: Type.Optional(Paise), static: Type.Optional(Type.Boolean()) }) } }, async (req) => {
    const ctx = tenantCtx(req, "bills.write");
    assertOutletAccess(ctx, req.body.outletId);
    const totalPaise = await withTenant(db, ctx.tenantId, async (tx) => {
      const exists = await tx.query("select 1 from outlets where id = $1 and deleted_at is null", [req.body.outletId]);
      if (!exists.rowCount) throw notFound("Outlet not found");
      if (req.body.totalPaise) return req.body.totalPaise;
      if (!req.body.static) throw badRequest("amount_required", "Enter the bill amount");
      // Static demo QR without an amount: use the programme's own minimum bill so the visit qualifies.
      const prog = await activeProgramForOutlet(tx, req.body.outletId, new Date());
      return prog?.rules.earn.minBillPaise ?? 0;
    });
    const stat = req.body.static === true;
    const claim: Claim = { tenantId: ctx.tenantId, outletId: req.body.outletId, totalPaise, nonce: stat ? STATIC_NONCE : randomBytes(8).toString("hex"), expiresAt: stat ? 0 : Date.now() + CLAIM_TTL_MS, userId: ctx.userId! };
    const token = signClaim(deps.cfg.tokenSecret, claim);
    return { nonce: claim.nonce, static: stat, url: `${webBase(req, deps.cfg)}/c/${token}`, expiresAt: stat ? null : new Date(claim.expiresAt).toISOString() };
  });

  /** Counter polls this to show "✓ Neha got a stamp" once the guest has scanned. */
  app.get("/counter/claims/:nonce", { schema: { tags: ["bills"], params: Type.Object({ nonce: Type.String({ pattern: "^[A-Za-z0-9_-]{8,32}$" }) }), querystring: Type.Object({ outletId: Uuid }) } }, async (req) => {
    const ctx = tenantCtx(req, "bills.write");
    assertOutletAccess(ctx, req.query.outletId);
    return withTenant(db, ctx.tenantId, async (tx) => {
      const r = await tx.query<{ guest_id: string | null; name: string | null; earned: number }>(
        `select b.guest_id, g.name as name,
                coalesce((select sum(t.units) from ledger_transactions t where t.bill_id = b.id and t.kind in ('earn','bonus')), 0)::int as earned
           from bills b left join guests g on g.id = b.guest_id
          where b.outlet_id = $1 and b.source = $2 and b.external_id = $3`,
        [req.query.outletId, CLAIM_SOURCE, externalId(req.params.nonce)],
      );
      const b = r.rows[0];
      if (!b) return { claimed: false };
      const prog = await activeProgramForOutlet(tx, req.query.outletId, new Date());
      return { claimed: true, guestName: b.name, earned: b.earned, unit: prog ? unitKind(prog.rules) : null };
    });
  });

  // ---------- guest side (public, opened by scanning) ----------
  app.get("/public/claim/:token", { ...limit, schema: { tags: ["public"], params: Type.Object({ token: Type.String({ maxLength: 400 }) }) } }, async (req) => {
    const c = parseClaim(deps.cfg.tokenSecret, req.params.token);
    return withTenant(db, c.tenantId, async (tx) => {
      const o = await tx.query<{ name: string }>("select name from outlets where id = $1 and deleted_at is null", [c.outletId]);
      if (!o.rows[0]) throw notFound("This QR code isn't valid");
      const org = await tx.query<{ name: string }>("select name from organizations where id = $1", [c.tenantId]);
      const used = isStatic(c) ? { rowCount: 0 } : await tx.query("select 1 from bills where outlet_id = $1 and source = $2 and external_id = $3", [c.outletId, CLAIM_SOURCE, externalId(c.nonce)]);
      const prog = await activeProgramForOutlet(tx, c.outletId, new Date());
      return {
        restaurant: org.rows[0]?.name ?? "",
        outlet: o.rows[0].name,
        totalPaise: c.totalPaise,
        static: isStatic(c),
        unit: prog ? unitKind(prog.rules) : null,
        stampsPerVisit: prog?.rules.earn.stampsPerVisit ?? null,
        signupBonus: prog?.rules.bonuses.signup ?? 0,
        expired: !isStatic(c) && Date.now() > c.expiresAt,
        used: Boolean(used.rowCount),
        noticeVersion: CONSENT_NOTICE_VERSION,
        notice:
          "We'll use your number to keep track of your rewards and send you updates about them on WhatsApp. If you tick the box, we'll also send occasional offers. Reply STOP anytime. You can ask us to delete your data.",
      };
    });
  });

  app.post(
    "/public/claim/:token",
    {
      ...limit,
      schema: {
        tags: ["public"],
        params: Type.Object({ token: Type.String({ maxLength: 400 }) }),
        body: Type.Object({
          phone: Type.String({ maxLength: 20 }),
          name: Type.Optional(Type.String({ maxLength: 120 })),
          /** Required only the first time (new guest): explicit consent to reward messages. */
          acceptRewardsMessages: Type.Optional(Type.Boolean()),
          marketing: Type.Optional(Type.Boolean()),
        }),
      },
    },
    async (req) => {
      const parsed = parseClaim(deps.cfg.tokenSecret, req.params.token);
      // A static QR is reusable: give each scan its own nonce, i.e. its own bill.
      const c = isStatic(parsed) ? { ...parsed, nonce: randomBytes(8).toString("hex"), expiresAt: Infinity } : parsed;
      if (Date.now() > c.expiresAt) throw new AppError(410, "claim_expired", "This QR code has expired. Ask the staff to show a new one.");
      const phone = toE164(req.body.phone);
      if (!phone) throw badRequest("invalid_phone", "Enter a valid mobile number");
      return withTenant(db, c.tenantId, async (tx) => {
        // Single use: if this claim already produced a bill, only its own guest gets their wallet back.
        const used = await tx.query<{ guest_id: string | null }>("select guest_id from bills where outlet_id = $1 and source = $2 and external_id = $3", [c.outletId, CLAIM_SOURCE, externalId(c.nonce)]);
        const existing = await findGuestByPhone(tx, phone);
        if (used.rows[0]) {
          if (existing && used.rows[0].guest_id === existing.id) return { walletUrl: `${webBase(req, deps.cfg)}/w/${walletToken(deps.cfg.tokenSecret, c.tenantId, existing.id)}`, earned: 0, bonus: 0, balance: null, held: null, alreadyClaimed: true };
          throw new AppError(409, "claim_used", "This QR code has already been used.");
        }
        if (!existing && req.body.acceptRewardsMessages !== true) throw new AppError(422, "consent_required", "First time here? Tick the box to join rewards.");
        const r = await ingestBill(
          tx,
          {
            tenantId: c.tenantId,
            outletId: c.outletId,
            source: CLAIM_SOURCE,
            actorUserId: c.userId,
            consent: existing ? null : { whatsappTransactional: true, whatsappMarketing: req.body.marketing === true },
          },
          {
            externalId: externalId(c.nonce),
            outletRef: null,
            billedAt: new Date(),
            status: "paid",
            channel: "dine_in",
            totalPaise: c.totalPaise,
            taxPaise: 0,
            deliveryPaise: 0,
            serviceChargePaise: 0,
            discountPaise: 0,
            guest: { phone, name: req.body.name?.trim() || null, email: null },
            items: [],
          },
        );
        if (r.replayed && r.guestId !== existing?.id) throw new AppError(409, "claim_used", "This QR code has already been used.");
        return { walletUrl: `${webBase(req, deps.cfg)}/w/${walletToken(deps.cfg.tokenSecret, c.tenantId, r.guestId!)}`, earned: r.earned, bonus: r.bonus, balance: r.balance, held: r.held, alreadyClaimed: false };
      });
    },
  );
}
