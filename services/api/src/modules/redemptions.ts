import type { Tx } from "@wapsi/db";
import { numericOtp, sha256 } from "@wapsi/db";
import { checkRedemption, redeemEntries } from "@wapsi/loyalty-engine";
import { AppError, conflict, notFound } from "../errors.js";
import { audit } from "../lib/audit.js";
import { guestAccount, guestBalance, postTransaction, reverseTransaction, systemAccount } from "./ledger.js";
import { activeProgramForOutlet } from "./programs.js";

const REFUSAL_COPY: Record<string, string> = {
  below_minimum: "Below the minimum needed to redeem",
  insufficient_balance: "Not enough balance",
  exceeds_bill_cap: "More than this bill allows",
  outlet_not_allowed: "Rewards can't be redeemed at this outlet",
  outside_window: "Rewards can't be redeemed at this time",
  invalid_amount: "Enter how much to redeem",
};

export interface RedemptionRequestInput {
  tenantId: string;
  guestId: string;
  outletId: string;
  billTotalPaise: number;
  units: number;
  actorUserId: string | null;
  rewardItemId?: string | null;
}

/**
 * Step 1: validate and, if the program requires it, issue an OTP to the guest.
 * Programs without OTP confirm immediately.
 */
export async function requestRedemption(tx: Tx, input: RedemptionRequestInput, sendOtp: (guestId: string, code: string) => Promise<void>) {
  const prog = await activeProgramForOutlet(tx, input.outletId, new Date());
  if (!prog) throw conflict("no_program", "No live loyalty program for this outlet");
  const balance = await guestBalance(tx, prog.programId, input.guestId);
  let d: ReturnType<typeof checkRedemption>;
  let rewardItemId: string | null = null;
  if (input.rewardItemId) {
    // Catalogue reward: a fixed number of points for a named item, regardless of bill size.
    const it = await tx.query<{ id: string; name: string; cost_units: number; value_paise: number; active: boolean }>("select id, name, cost_units, value_paise, active from reward_items where id = $1", [input.rewardItemId]);
    const item = it.rows[0];
    if (!item || !item.active) throw notFound("Reward not found");
    if (balance < item.cost_units) throw new AppError(422, "insufficient_balance", `Needs ${item.cost_units} points; the guest has ${balance}`, { balance });
    d = { ok: true, units: item.cost_units, valuePaise: item.value_paise, rewardName: item.name };
    rewardItemId = item.id;
  } else d = checkRedemption(prog.rules, {
    balanceUnits: balance,
    billTotalPaise: input.billTotalPaise,
    requestedUnits: input.units,
    outletId: input.outletId,
    at: new Date(),
  });
  if (!d.ok) throw new AppError(422, d.reason, REFUSAL_COPY[d.reason] ?? d.reason, { maxUnits: d.maxUnits, balance });

  const otp = prog.rules.redemption.otpRequired ? numericOtp() : null;
  const r = await tx.query<{ id: string }>(
    `insert into redemptions (tenant_id, program_id, guest_id, outlet_id, units, value_paise, bill_total_paise, reward_name, status, otp_hash, otp_expires_at, requested_by, reward_item_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9, case when $9::text is null then null else now() + interval '5 minutes' end, $10, $11) returning id`,
    [input.tenantId, prog.programId, input.guestId, input.outletId, d.units, d.valuePaise, input.billTotalPaise, d.rewardName, otp ? sha256(otp) : null, input.actorUserId, rewardItemId],
  );
  const redemptionId = r.rows[0]!.id;
  if (!otp) {
    const done = await finalise(tx, input.tenantId, redemptionId, input.actorUserId);
    return { redemptionId, otpRequired: false, devOtp: null, ...done };
  }
  await sendOtp(input.guestId, otp);
  return { redemptionId, otpRequired: true, devOtp: otp, units: d.units, valuePaise: d.valuePaise, rewardName: d.rewardName, balance };
}

/** Step 2: verify the OTP (max 5 attempts, 5 minutes) and post the redemption exactly once. */
export async function confirmRedemption(tx: Tx, tenantId: string, redemptionId: string, otp: string, actor: string | null) {
  const r = await tx.query<{ status: string; otp_hash: string | null; otp_expires_at: Date | null; otp_attempts: number }>(
    "select status, otp_hash, otp_expires_at, otp_attempts from redemptions where id = $1 for update",
    [redemptionId],
  );
  const red = r.rows[0];
  if (!red) throw notFound("Redemption not found");
  if (red.status === "confirmed") return { ...(await summary(tx, redemptionId)), replayed: true };
  if (red.status !== "pending") throw conflict("redemption_closed", "This redemption is no longer open");
  if (!red.otp_expires_at || red.otp_expires_at < new Date()) {
    await tx.query("update redemptions set status = 'expired' where id = $1", [redemptionId]);
    throw conflict("otp_expired", "The code expired. Start again.");
  }
  if (red.otp_attempts >= 5) throw conflict("otp_locked", "Too many wrong codes. Start again.");
  if (sha256(otp) !== red.otp_hash) {
    await tx.query("update redemptions set otp_attempts = otp_attempts + 1 where id = $1", [redemptionId]);
    // Commit the attempt count even though we report failure.
    return { ok: false as const, error: "otp_mismatch", attemptsLeft: 4 - red.otp_attempts };
  }
  return { ...(await finalise(tx, tenantId, redemptionId, actor)), replayed: false };
}

async function finalise(tx: Tx, tenantId: string, redemptionId: string, actor: string | null) {
  const r = await tx.query<{ program_id: string; guest_id: string; units: number }>("select program_id, guest_id, units from redemptions where id = $1", [
    redemptionId,
  ]);
  const red = r.rows[0]!;
  const g = await guestAccount(tx, tenantId, red.program_id, red.guest_id);
  const redeemed = await systemAccount(tx, tenantId, red.program_id, "redeemed");
  await postTransaction(tx, {
    tenantId,
    programId: red.program_id,
    kind: "redeem",
    idempotencyKey: `redeem:${redemptionId}`,
    entries: redeemEntries(g, redeemed, red.units),
    units: -red.units,
    guestId: red.guest_id,
    redemptionId,
    actorUserId: actor,
  });
  await tx.query("update redemptions set status = 'confirmed', confirmed_at = now(), otp_hash = null where id = $1", [redemptionId]);
  await audit(tx, tenantId, { actorUserId: actor, action: "redemption.confirm", entity: "redemption", entityId: redemptionId, data: { units: red.units } });
  return summary(tx, redemptionId);
}

async function summary(tx: Tx, redemptionId: string) {
  const r = await tx.query<{ program_id: string; guest_id: string; units: number; value_paise: number; reward_name: string | null }>(
    "select program_id, guest_id, units, value_paise, reward_name from redemptions where id = $1",
    [redemptionId],
  );
  const red = r.rows[0]!;
  return { ok: true as const, units: red.units, valuePaise: red.value_paise, rewardName: red.reward_name, balance: await guestBalance(tx, red.program_id, red.guest_id) };
}

/** Undo a confirmed redemption (e.g. the bill was voided). Manager permission; audited. */
export async function reverseRedemption(tx: Tx, tenantId: string, redemptionId: string, actor: string | null) {
  const t = await tx.query<{ id: string }>("select id from ledger_transactions where redemption_id = $1 and kind = 'redeem'", [redemptionId]);
  if (!t.rows[0]) throw notFound("Redemption has no ledger posting");
  const res = await reverseTransaction(tx, tenantId, t.rows[0].id, actor, "redemption reversed");
  await tx.query("update redemptions set status = 'reversed' where id = $1", [redemptionId]);
  return res;
}
