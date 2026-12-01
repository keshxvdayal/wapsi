import type { MessageCategory } from "./rates.js";

export interface SuppressionPolicy {
  /** Minutes after IST midnight. Quiet when start > end wraps midnight (e.g. 1260..540 = 21:00–09:00). */
  quietStartMinute: number;
  quietEndMinute: number;
  /** Max marketing messages per guest in the rolling window */
  frequencyCap: number;
  frequencyWindowDays: number;
}

export interface RecipientState {
  consented: boolean;
  optedOut: boolean;
  /** Timestamps of marketing messages sent to this guest */
  recentMarketingSends: Date[];
}

export type SuppressionReason = "no_consent" | "opted_out" | "frequency_cap";

/** Why a guest must be skipped, or null to send. Utility messages skip the frequency cap. Consent is always required. */
export function suppressionReason(
  policy: SuppressionPolicy,
  state: RecipientState,
  category: MessageCategory,
  now: Date,
): SuppressionReason | null {
  if (state.optedOut) return "opted_out";
  if (!state.consented) return "no_consent";
  if (category === "marketing") {
    const since = now.getTime() - policy.frequencyWindowDays * 86_400_000;
    const n = state.recentMarketingSends.filter((d) => d.getTime() > since).length;
    if (n >= policy.frequencyCap) return "frequency_cap";
  }
  return null;
}

function istMinute(at: Date): number {
  const s = new Date(at.getTime() + 330 * 60_000);
  return s.getUTCHours() * 60 + s.getUTCMinutes();
}

export function inQuietHours(policy: Pick<SuppressionPolicy, "quietStartMinute" | "quietEndMinute">, at: Date): boolean {
  const m = istMinute(at);
  const { quietStartMinute: s, quietEndMinute: e } = policy;
  if (s === e) return false;
  return s < e ? m >= s && m < e : m >= s || m < e;
}

/** Next instant (UTC) at which sending is allowed. Returns `at` if not in quiet hours. */
export function nextSendableAt(policy: Pick<SuppressionPolicy, "quietStartMinute" | "quietEndMinute">, at: Date): Date {
  if (!inQuietHours(policy, at)) return at;
  const m = istMinute(at);
  let delta = policy.quietEndMinute - m;
  if (delta <= 0) delta += 1440;
  const d = new Date(at.getTime() + delta * 60_000);
  d.setUTCSeconds(0, 0);
  return d;
}

export const DEFAULT_POLICY: SuppressionPolicy = {
  quietStartMinute: 21 * 60,
  quietEndMinute: 9 * 60,
  frequencyCap: 2,
  frequencyWindowDays: 7,
};
