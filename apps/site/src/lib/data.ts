/**
 * Prices and message rates come from the API (which reads them from the database), never
 * from constants in the site. If the API is unreachable the page says so rather than guessing.
 */
const API = process.env.API_URL ?? "http://localhost:4000";

export interface Plan { code: string; name: string; description: string; monthly_paise: number; annual_paise: number; entitlements: Record<string, unknown> }
export interface RateCard { country: string; category: string; rateMicro: number; taxBps: number; effectiveFrom: string; source: string }

export async function getPlans(): Promise<Plan[] | null> {
  try {
    const r = await fetch(`${API}/v1/public/plans`, { next: { revalidate: 300 } });
    return r.ok ? ((await r.json()) as { plans: Plan[] }).plans : null;
  } catch {
    return null;
  }
}

export async function getRateCards(): Promise<RateCard[] | null> {
  try {
    const r = await fetch(`${API}/v1/public/rate-cards`, { next: { revalidate: 300 } });
    return r.ok ? ((await r.json()) as { rateCards: RateCard[] }).rateCards : null;
  } catch {
    return null;
  }
}

export const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

export interface Rates {
  marketingMicro: number | null;
  utilityMicro: number | null;
  taxBps: number;
  source: string | null;
}

export function ratesFrom(cards: RateCard[] | null): Rates {
  const m = cards?.find((c) => c.country === "IN" && c.category === "marketing");
  const u = cards?.find((c) => c.country === "IN" && c.category === "utility");
  // GST falls back to the statutory 18% only for display when no card loaded; rates themselves are never assumed.
  return { marketingMicro: m?.rateMicro ?? null, utilityMicro: u?.rateMicro ?? null, taxBps: m?.taxBps ?? 1800, source: m?.source ?? null };
}
