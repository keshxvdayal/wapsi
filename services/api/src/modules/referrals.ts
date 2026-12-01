import { randomInt } from "node:crypto";
import type { Tx } from "@wapsi/db";
import { audit } from "../lib/audit.js";
import { grantBonus } from "./guests.js";
import type { ActiveProgram } from "./programs.js";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I

export function newReferralCode(): string {
  let s = "";
  for (let i = 0; i < 6; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

export interface ReferralSettings {
  enabled: boolean;
  referrer_bonus: number;
  referee_bonus: number;
  monthly_cap_per_referrer: number;
  min_first_bill_paise: number;
}

export async function getReferralSettings(tx: Tx, tenantId: string): Promise<ReferralSettings> {
  await tx.query("insert into referral_settings (tenant_id) values ($1) on conflict do nothing", [tenantId]);
  return (await tx.query<ReferralSettings>("select enabled, referrer_bonus, referee_bonus, monthly_cap_per_referrer, min_first_bill_paise from referral_settings where tenant_id = $1", [tenantId])).rows[0]!;
}

export async function updateReferralSettings(tx: Tx, tenantId: string, s: Partial<ReferralSettings>, actor: string | null) {
  await getReferralSettings(tx, tenantId);
  await tx.query(
    `update referral_settings set enabled = coalesce($2, enabled), referrer_bonus = coalesce($3, referrer_bonus), referee_bonus = coalesce($4, referee_bonus),
       monthly_cap_per_referrer = coalesce($5, monthly_cap_per_referrer), min_first_bill_paise = coalesce($6, min_first_bill_paise), updated_at = now() where tenant_id = $1`,
    [tenantId, s.enabled, s.referrer_bonus, s.referee_bonus, s.monthly_cap_per_referrer, s.min_first_bill_paise],
  );
  await audit(tx, tenantId, { actorUserId: actor, action: "referrals.settings", entity: "referral_settings", data: s as Record<string, unknown> });
  return getReferralSettings(tx, tenantId);
}

/**
 * Link a brand-new guest to the guest who referred them. Fraud controls: only new guests can be
 * referred, never yourself, and each referrer is capped per month. Rejections are recorded, not silent.
 */
export async function attachReferral(tx: Tx, tenantId: string, refereeId: string, code: string): Promise<"pending" | "rejected" | "ignored"> {
  const s = await getReferralSettings(tx, tenantId);
  if (!s.enabled) return "ignored";
  const ref = await tx.query<{ id: string }>("select id from guests where referral_code = $1 and erased_at is null", [code.trim().toUpperCase()]);
  const referrer = ref.rows[0];
  if (!referrer || referrer.id === refereeId) return "ignored";
  const used = await tx.query<{ n: number }>(
    "select count(*)::int as n from referrals where referrer_guest_id = $1 and created_at > date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'",
    [referrer.id],
  );
  const overCap = used.rows[0]!.n >= s.monthly_cap_per_referrer;
  await tx.query(
    "insert into referrals (tenant_id, referrer_guest_id, referee_guest_id, status, reject_reason) values ($1,$2,$3,$4,$5) on conflict (tenant_id, referee_guest_id) do nothing",
    [tenantId, referrer.id, refereeId, overCap ? "rejected" : "pending", overCap ? "monthly_cap" : null],
  );
  return overCap ? "rejected" : "pending";
}

/** On the referee's first qualifying paid bill, reward both sides exactly once. Returns the referee's bonus. */
export async function qualifyReferral(tx: Tx, tenantId: string, prog: ActiveProgram, guestId: string, billId: string, totalPaise: number): Promise<number> {
  const r = await tx.query<{ id: string; referrer_guest_id: string }>("select id, referrer_guest_id from referrals where referee_guest_id = $1 and status = 'pending' for update", [guestId]);
  const ref = r.rows[0];
  if (!ref) return 0;
  const s = await getReferralSettings(tx, tenantId);
  if (totalPaise < s.min_first_bill_paise) return 0;
  await grantBonus(tx, tenantId, prog.programId, prog.versionId, ref.referrer_guest_id, "referral_referrer", s.referrer_bonus, prog.rules, `:${ref.id}`);
  const got = await grantBonus(tx, tenantId, prog.programId, prog.versionId, guestId, "referral_referee", s.referee_bonus, prog.rules, `:${ref.id}`);
  await tx.query("update referrals set status = 'rewarded', rewarded_at = now(), qualifying_bill_id = $2 where id = $1", [ref.id, billId]);
  return got;
}

export async function referralOverview(tx: Tx, tenantId: string) {
  const settings = await getReferralSettings(tx, tenantId);
  const totals = await tx.query<{ status: string; n: number }>("select status, count(*)::int as n from referrals group by status");
  const revenue = await tx.query<{ revenue: number; guests: number }>(
    `select coalesce(sum(b.total_paise),0)::bigint as revenue, count(distinct r.referee_guest_id)::int as guests
       from referrals r join bills b on b.guest_id = r.referee_guest_id and b.status = 'paid' where r.status = 'rewarded'`,
  );
  const top = await tx.query<{ guest_id: string; name: string | null; phone_last4: string; referrals: number; rewarded: number }>(
    `select g.id as guest_id, g.name, g.phone_last4, count(*)::int as referrals, count(*) filter (where r.status = 'rewarded')::int as rewarded
       from referrals r join guests g on g.id = r.referrer_guest_id group by g.id order by rewarded desc, referrals desc limit 10`,
  );
  const recent = await tx.query(
    `select r.id, r.status, r.reject_reason, r.created_at, r.rewarded_at, a.name as referrer_name, b.name as referee_name
       from referrals r join guests a on a.id = r.referrer_guest_id join guests b on b.id = r.referee_guest_id order by r.created_at desc limit 20`,
  );
  const by = Object.fromEntries(totals.rows.map((t) => [t.status, t.n]));
  return {
    settings,
    totals: { total: totals.rows.reduce((a, b) => a + b.n, 0), pending: by.pending ?? 0, rewarded: by.rewarded ?? 0, rejected: by.rejected ?? 0 },
    referredRevenuePaise: revenue.rows[0]!.revenue,
    topReferrers: top.rows,
    recent: recent.rows,
  };
}
