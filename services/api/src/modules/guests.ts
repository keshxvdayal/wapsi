import type { Tx } from "@wapsi/db";
import { decryptPII, encryptPII, lookupHash } from "@wapsi/db";
import { bonusFor, lotExpiry, earnEntries } from "@wapsi/loyalty-engine";
import { badRequest, notFound } from "../errors.js";
import { audit, emit } from "../lib/audit.js";
import { guestAccount, guestBalance, postTransaction, systemAccount } from "./ledger.js";
import { liveProgramForBrand } from "./programs.js";
import { attachReferral, newReferralCode } from "./referrals.js";

export const CONSENT_NOTICE_VERSION = "2026-12-v1-placeholder";

export interface GuestRow {
  id: string;
  phone_enc: string;
  phone_last4: string;
  name: string | null;
  email: string | null;
  birthday: string | null;
  anniversary: string | null;
  source: string;
  first_seen_at: Date;
  last_visit_at: Date | null;
  visit_count: number;
  total_spend_paise: number;
  created_at: Date;
  erased_at: Date | null;
}

export interface UpsertGuestInput {
  phone: string; // E.164, already validated
  name?: string | null;
  email?: string | null;
  birthday?: string | null; // MM-DD
  anniversary?: string | null;
  source: string;
  consent?: { whatsappMarketing: boolean; whatsappTransactional: boolean } | null;
  capturedBy?: string | null;
  brandId?: string | null;
  outletId?: string | null;
  /** Code of the guest who referred this (new) guest */
  referralCode?: string | null;
}

const MMDD = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export async function upsertGuest(tx: Tx, tenantId: string, input: UpsertGuestInput): Promise<{ guest: GuestRow; created: boolean; bonus: number }> {
  for (const k of ["birthday", "anniversary"] as const) if (input[k] && !MMDD.test(input[k]!)) throw badRequest("invalid_date", `${k} must be MM-DD`);
  const hash = lookupHash(input.phone);
  const r = await tx.query<GuestRow & { inserted: boolean }>(
    `insert into guests (tenant_id, phone_hash, phone_enc, phone_last4, name, email, birthday, anniversary, source, enrolled_by, enrolled_outlet_id, referral_code)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     on conflict (tenant_id, phone_hash) do update set
       name = coalesce(guests.name, excluded.name),
       email = coalesce(guests.email, excluded.email),
       birthday = coalesce(guests.birthday, excluded.birthday),
       anniversary = coalesce(guests.anniversary, excluded.anniversary)
     returning *, (xmax = 0) as inserted`,
    [tenantId, hash, encryptPII(input.phone), input.phone.slice(-4), input.name ?? null, input.email ?? null, input.birthday ?? null, input.anniversary ?? null, input.source, input.capturedBy ?? null, input.outletId ?? null, newReferralCode()],
  );
  const { inserted, ...guest } = r.rows[0]!;
  if (guest.erased_at) throw badRequest("guest_erased", "This guest asked for their data to be erased");

  if (input.consent) {
    await recordConsent(tx, tenantId, guest.id, "whatsapp", "marketing", input.consent.whatsappMarketing, input.source, input.capturedBy ?? null);
    await recordConsent(tx, tenantId, guest.id, "whatsapp", "transactional", input.consent.whatsappTransactional, input.source, input.capturedBy ?? null);
  }

  let bonus = 0;
  if (input.brandId) {
    const prog = await liveProgramForBrand(tx, input.brandId);
    if (prog) {
      if (inserted) bonus += await grantBonus(tx, tenantId, prog.programId, prog.versionId, guest.id, "signup", bonusFor(prog.rules, "signup"), prog.rules);
      if (input.birthday && input.anniversary && input.name)
        bonus += await grantBonus(tx, tenantId, prog.programId, prog.versionId, guest.id, "profileCompletion", bonusFor(prog.rules, "profileCompletion"), prog.rules);
    }
  }
  if (inserted && input.referralCode) await attachReferral(tx, tenantId, guest.id, input.referralCode);
  if (inserted) await emit(tx, tenantId, "guest.enrolled", { guestId: guest.id, source: input.source });
  return { guest, created: inserted, bonus };
}

const BONUS_NOTE: Record<string, string> = {
  signup: "Joining bonus",
  firstVisit: "First visit bonus",
  birthday: "Birthday bonus",
  anniversary: "Anniversary bonus",
  profileCompletion: "Completed profile",
  review: "Thanks for the review",
  referral_referrer: "Friend joined with your invite",
  referral_referee: "Welcome gift from a friend",
};

export async function grantBonus(
  tx: Tx,
  tenantId: string,
  programId: string,
  versionId: string,
  guestId: string,
  event: string,
  units: number,
  rules: Parameters<typeof lotExpiry>[0],
  keySuffix = "",
): Promise<number> {
  if (units <= 0) return 0;
  const g = await guestAccount(tx, tenantId, programId, guestId);
  const issued = await systemAccount(tx, tenantId, programId, "issued");
  const now = new Date();
  const res = await postTransaction(tx, {
    tenantId,
    programId,
    kind: "bonus",
    idempotencyKey: `bonus:${event}:${guestId}${keySuffix}`,
    entries: earnEntries(g, issued, units),
    units,
    guestId,
    programVersionId: versionId,
    expiresAt: lotExpiry(rules, now),
    note: BONUS_NOTE[event] ?? `${event} bonus`,
  });
  return res.replayed ? 0 : units;
}

export async function recordConsent(
  tx: Tx,
  tenantId: string,
  guestId: string,
  channel: "whatsapp" | "sms" | "email",
  purpose: "marketing" | "transactional",
  granted: boolean,
  source: string,
  capturedBy: string | null,
) {
  const cur = await currentConsent(tx, guestId, channel, purpose);
  const status = granted ? "granted" : "revoked";
  if (cur === status) return;
  if (!granted && cur === null) return; // nothing to revoke; absence already means "no"
  await tx.query(
    "insert into guest_consents (tenant_id, guest_id, channel, purpose, status, source, notice_version, captured_by) values ($1,$2,$3,$4,$5,$6,$7,$8)",
    [tenantId, guestId, channel, purpose, status, source, CONSENT_NOTICE_VERSION, capturedBy],
  );
}

export async function currentConsent(tx: Tx, guestId: string, channel: string, purpose: string): Promise<"granted" | "revoked" | null> {
  const r = await tx.query<{ status: "granted" | "revoked" }>(
    "select status from guest_consents where guest_id = $1 and channel = $2 and purpose = $3 order by created_at desc, id desc limit 1",
    [guestId, channel, purpose],
  );
  return r.rows[0]?.status ?? null;
}

export async function findGuestByPhone(tx: Tx, phone: string): Promise<GuestRow | null> {
  const r = await tx.query<GuestRow>("select * from guests where phone_hash = $1 and erased_at is null", [lookupHash(phone)]);
  return r.rows[0] ?? null;
}

export async function getGuest(tx: Tx, id: string): Promise<GuestRow> {
  const r = await tx.query<GuestRow>("select * from guests where id = $1", [id]);
  if (!r.rows[0]) throw notFound("Guest not found");
  return r.rows[0];
}

export function presentGuest(g: GuestRow, opts: { revealPhone: boolean }) {
  return {
    id: g.id,
    phone: g.erased_at ? null : opts.revealPhone ? decryptPII(g.phone_enc) : `●●●●●●${g.phone_last4}`,
    name: g.name,
    email: opts.revealPhone ? g.email : null,
    birthday: g.birthday,
    anniversary: g.anniversary,
    source: g.source,
    firstSeenAt: g.first_seen_at,
    lastVisitAt: g.last_visit_at,
    visitCount: g.visit_count,
    totalSpendPaise: g.total_spend_paise,
    averageOrderPaise: g.visit_count > 0 ? Math.round(g.total_spend_paise / g.visit_count) : 0,
    erased: Boolean(g.erased_at),
  };
}

export async function guestProfile(tx: Tx, id: string, brandId: string | null, revealPhone: boolean) {
  const g = await getGuest(tx, id);
  const prog = brandId ? await liveProgramForBrand(tx, brandId) : null;
  const balance = prog ? await guestBalance(tx, prog.programId, id) : 0;
  const bills = await tx.query(
    "select id, outlet_id, billed_at, total_paise, status, source from bills where guest_id = $1 order by billed_at desc limit 20",
    [id],
  );
  const activity = await tx.query(
    `select t.id, t.kind, t.units, t.note, coalesce(b.billed_at, t.created_at) as created_at, t.bill_id, t.redemption_id
       from ledger_transactions t left join bills b on b.id = t.bill_id
      where t.guest_id = $1 order by coalesce(b.billed_at, t.created_at) desc, t.created_at desc limit 25`,
    [id],
  );
  const favourites = await tx.query<{ name: string; n: number }>(
    `select bi.name, sum(bi.quantity)::int as n from bill_items bi join bills b on b.id = bi.bill_id
      where b.guest_id = $1 and b.status = 'paid' group by bi.name order by n desc limit 5`,
    [id],
  );
  const consents = {
    whatsappMarketing: (await currentConsent(tx, id, "whatsapp", "marketing")) === "granted",
    whatsappTransactional: (await currentConsent(tx, id, "whatsapp", "transactional")) === "granted",
  };
  const seg = await tx.query<{ segment: string; frequency: number; monetary_paise: number; recency_days: number | null }>("select segment, frequency, monetary_paise, recency_days from guest_rfm where id = $1", [id]);
  const feedback = await tx.query("select id, rating, comment, tags, status, created_at from feedback where guest_id = $1 order by created_at desc limit 10", [id]);
  const referral = await tx.query<{ referral_code: string | null; referred: number; rewarded: number }>(
    `select g.referral_code, (select count(*)::int from referrals r where r.referrer_guest_id = g.id) as referred,
            (select count(*)::int from referrals r where r.referrer_guest_id = g.id and r.status = 'rewarded') as rewarded from guests g where g.id = $1`,
    [id],
  );
  const referredBy = await tx.query<{ id: string; name: string | null; status: string }>(
    "select a.id, a.name, r.status from referrals r join guests a on a.id = r.referrer_guest_id where r.referee_guest_id = $1",
    [id],
  );
  const monthly = await tx.query<{ month: string; visits: number; spend: number }>(
    `select to_char(date_trunc('month', billed_at at time zone 'Asia/Kolkata'), 'YYYY-MM') as month, count(*)::int as visits, sum(total_paise)::bigint as spend
       from bills where guest_id = $1 and status = 'paid' and billed_at > now() - interval '12 months' group by 1 order by 1`,
    [id],
  );
  return {
    rfm: seg.rows[0] ?? null,
    feedback: feedback.rows,
    referral: { code: referral.rows[0]?.referral_code ?? null, referred: referral.rows[0]?.referred ?? 0, rewarded: referral.rows[0]?.rewarded ?? 0, referredBy: referredBy.rows[0] ?? null },
    monthly: monthly.rows,
    guest: presentGuest(g, { revealPhone }),
    balance,
    programId: prog?.programId ?? null,
    unit: prog ? (prog.rules.kind === "stamp_card" ? "stamps" : prog.rules.kind === "cashback" ? "paise" : "points") : null,
    consents,
    bills: bills.rows,
    activity: activity.rows,
    favouriteItems: favourites.rows,
  };
}

export async function listGuests(
  tx: Tx,
  q: { search?: string; phone?: string; cursor?: string; limit: number; lapsedDays?: number; segment?: string },
): Promise<{ items: (GuestRow & { segment: string | null })[]; nextCursor: string | null }> {
  const params: unknown[] = [];
  const p = (v: unknown) => (params.push(v), `$${params.length}`);
  const where: string[] = ["g.erased_at is null"];
  if (q.phone) where.push(`g.phone_hash = ${p(lookupHash(q.phone))}`);
  else if (q.search) {
    const term = p(`%${q.search.replace(/[%_]/g, "")}%`);
    where.push(`(g.name ilike ${term} or g.phone_last4 = right(${term}, 4))`);
  }
  if (q.segment) where.push(`r.segment = ${p(q.segment)}`);
  if (q.lapsedDays) where.push(`g.last_visit_at < now() - make_interval(days => ${p(q.lapsedDays)})`);
  if (q.cursor) {
    const [ts, id] = Buffer.from(q.cursor, "base64url").toString().split("|");
    where.push(`(g.created_at, g.id) < (${p(ts)}::timestamptz, ${p(id)}::uuid)`);
  }
  const r = await tx.query<GuestRow & { segment: string | null }>(
    `select g.*, r.segment from guests g left join guest_rfm r on r.id = g.id
      where ${where.join(" and ")} order by g.created_at desc, g.id desc limit ${p(q.limit + 1)}`,
    params,
  );
  const items = r.rows.slice(0, q.limit);
  const last = items[items.length - 1];
  const nextCursor = r.rows.length > q.limit && last ? Buffer.from(`${last.created_at.toISOString()}|${last.id}`).toString("base64url") : null;
  return { items, nextCursor };
}

/**
 * DPDP-ready erasure: removes PII, keeps anonymous ledger/bill rows so the restaurant's books
 * still balance. Consent is revoked. Irreversible.
 */
export async function eraseGuest(tx: Tx, tenantId: string, id: string, actor: string | null) {
  const g = await getGuest(tx, id);
  if (g.erased_at) return;
  for (const purpose of ["marketing", "transactional"] as const) await recordConsent(tx, tenantId, id, "whatsapp", purpose, false, "erasure", actor);
  await tx.query(
    `update guests set phone_hash = 'erased:' || id, phone_enc = $2, phone_last4 = '0000', name = null, email = null,
       birthday = null, anniversary = null, erased_at = now() where id = $1`,
    [id, encryptPII("erased")],
  );
  await tx.query("update bills set raw = null where guest_id = $1", [id]);
  await audit(tx, tenantId, { actorUserId: actor, action: "guest.erase", entity: "guest", entityId: id });
}
