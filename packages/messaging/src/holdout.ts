import { createHash } from "node:crypto";

export type HoldoutGroup = "treated" | "control";

/**
 * Deterministic, uniform assignment: SHA-256(campaignId:guestId) → bucket 0..9999.
 * Same inputs always give the same group, so re-running assignment can't move a guest.
 */
export function assignGroup(campaignId: string, guestId: string, holdoutBps: number): HoldoutGroup {
  if (!Number.isInteger(holdoutBps) || holdoutBps < 0 || holdoutBps > 5000) throw new RangeError("holdoutBps must be 0..5000");
  if (holdoutBps === 0) return "treated";
  const h = createHash("sha256").update(`${campaignId}:${guestId}`).digest();
  const bucket = h.readUInt32BE(0) % 10000;
  return bucket < holdoutBps ? "control" : "treated";
}

export const DEFAULT_HOLDOUT_BPS = 1000;
export const MIN_RECOMMENDED_HOLDOUT_BPS = 500;

export function holdoutWarning(holdoutBps: number): string | null {
  if (holdoutBps === 0) return "Holdout is off. We can show what guests did after the message, but not whether the message caused it.";
  if (holdoutBps < MIN_RECOMMENDED_HOLDOUT_BPS) return "Holdout is below 5%. Results will take longer to become reliable.";
  return null;
}
