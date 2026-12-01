import type { Tx } from "@wapsi/db";
import { affordableMessages, budgetMonth, DEFAULT_POLICY, type SuppressionPolicy } from "@wapsi/messaging";

export interface MessagingSettings {
  monthly_cap_micro: number;
  budget_month: string;
  month_spent_micro: number;
  quiet_start_minute: number;
  quiet_end_minute: number;
  frequency_cap: number;
  frequency_window_days: number;
  holdout_bps: number;
  attribution_days: number;
}

export async function getSettings(tx: Tx, tenantId: string, lock = false): Promise<MessagingSettings> {
  await tx.query("insert into messaging_settings (tenant_id) values ($1) on conflict do nothing", [tenantId]);
  const r = await tx.query<MessagingSettings>(`select * from messaging_settings where tenant_id = $1 ${lock ? "for update" : ""}`, [tenantId]);
  const s = r.rows[0]!;
  const month = budgetMonth(new Date());
  if (s.budget_month !== month) {
    // New IST month: the spend counter resets. Wallet entries keep the full history.
    await tx.query("update messaging_settings set budget_month = $2, month_spent_micro = 0 where tenant_id = $1", [tenantId, month]);
    s.budget_month = month;
    s.month_spent_micro = 0;
  }
  return s;
}

export function policyFrom(s: MessagingSettings): SuppressionPolicy {
  return {
    quietStartMinute: s.quiet_start_minute ?? DEFAULT_POLICY.quietStartMinute,
    quietEndMinute: s.quiet_end_minute ?? DEFAULT_POLICY.quietEndMinute,
    frequencyCap: s.frequency_cap,
    frequencyWindowDays: s.frequency_window_days,
  };
}

/**
 * Reserve budget for up to `count` messages at `unitMicro` each. Locks the tenant's settings
 * row, so concurrent campaigns and journeys can never jointly exceed the monthly cap.
 * Writes one wallet charge per key. Returns how many were reserved (a prefix of `keys`).
 */
export async function reserveSpend(
  tx: Tx,
  tenantId: string,
  keys: string[],
  unitMicro: number,
  meta: { rateCardId: string; campaignId?: string | null; recipientIds?: (string | null)[] },
): Promise<number> {
  const s = await getSettings(tx, tenantId, true);
  const k = affordableMessages({ monthlyCapMicro: s.monthly_cap_micro, spentThisMonthMicro: s.month_spent_micro }, unitMicro, keys.length);
  if (k === 0) return 0;
  const reserved = keys.slice(0, k);
  await tx.query(
    `insert into message_wallet_entries (tenant_id, kind, amount_micro, budget_month, campaign_id, recipient_id, rate_card_id, idempotency_key)
     select $1, 'charge', $2, $3, $4, r, $5, k from unnest($6::text[], $7::uuid[]) as u(k, r)`,
    [tenantId, unitMicro, s.budget_month, meta.campaignId ?? null, meta.rateCardId, reserved, (meta.recipientIds ?? reserved.map(() => null)).slice(0, k)],
  );
  await tx.query("update messaging_settings set month_spent_micro = month_spent_micro + $2, updated_at = now() where tenant_id = $1", [tenantId, unitMicro * k]);
  return k;
}

/** Refund a reserved message (send failed, or Meta reported it non-billable). Idempotent per key. */
export async function refundSpend(tx: Tx, tenantId: string, key: string, amountMicro: number, campaignId: string | null): Promise<boolean> {
  if (amountMicro <= 0) return false;
  const s = await getSettings(tx, tenantId, true);
  const ins = await tx.query(
    `insert into message_wallet_entries (tenant_id, kind, amount_micro, budget_month, campaign_id, idempotency_key)
     values ($1, 'refund', $2, $3, $4, $5) on conflict (tenant_id, idempotency_key) do nothing`,
    [tenantId, -amountMicro, s.budget_month, campaignId, key],
  );
  if (!ins.rowCount) return false;
  await tx.query("update messaging_settings set month_spent_micro = greatest(month_spent_micro - $2, 0) where tenant_id = $1", [tenantId, amountMicro]);
  if (campaignId) await tx.query("update campaigns set spent_micro = greatest(spent_micro - $2, 0) where id = $1", [campaignId, amountMicro]);
  return true;
}
