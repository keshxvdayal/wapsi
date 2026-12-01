import type { Db } from "./index.js";

/**
 * Global reference data. Every value here is an ASSUMPTION from the brief (see ASSUMPTIONS.md
 * A5/A6) and is labelled with its source. Edit via the back-office or a new seed, never in code.
 */
export const SEED_RATE_CARDS = [
  {
    country: "IN",
    category: "marketing",
    rate_micro: 863_100, // ₹0.8631
    tax_bps: 1800,
    effective_from: "2026-01-01T00:00:00Z",
    source: "Brief (1 Dec 2026): Meta India marketing rate at last check. UNVERIFIED: confirm against Meta's current rate card before charging customers.",
  },
  {
    country: "IN",
    category: "utility",
    rate_micro: 115_000, // ₹0.115
    tax_bps: 1800,
    effective_from: "2026-01-01T00:00:00Z",
    source: "Brief (1 Dec 2026): Meta India utility rate at last check. UNVERIFIED: confirm against Meta's current rate card before charging customers.",
  },
] as const;

export const SEED_PLANS = [
  {
    code: "free",
    name: "Free",
    description: "One outlet, basic loyalty, full data export. No card needed.",
    monthly_paise: 0,
    annual_paise: 0,
    sort: 0,
    entitlements: { maxOutlets: 1, maxActiveGuests: 500, campaigns: false, journeys: true, liftReports: false, apiAccess: false, csvImport: true, dataExport: true },
  },
  {
    code: "core",
    name: "Core",
    description: "Loyalty, WhatsApp campaigns with cost caps, journeys and holdout reports.",
    monthly_paise: 169_900,
    annual_paise: 1_699_000,
    sort: 1,
    entitlements: { maxOutlets: null, maxActiveGuests: 5000, campaigns: true, journeys: true, liftReports: true, apiAccess: false, csvImport: true, dataExport: true },
  },
  {
    code: "growth",
    name: "Growth",
    description: "Everything in Core, unlimited guests, API access and integrations.",
    monthly_paise: 319_900,
    annual_paise: 3_199_000,
    sort: 2,
    entitlements: { maxOutlets: null, maxActiveGuests: null, campaigns: true, journeys: true, liftReports: true, apiAccess: true, csvImport: true, dataExport: true },
  },
] as const;

export async function seedGlobal(db: Db): Promise<void> {
  for (const p of SEED_PLANS) {
    await db.query(
      `insert into plans (code, name, description, monthly_paise, annual_paise, entitlements, sort)
       values ($1,$2,$3,$4,$5,$6,$7)
       on conflict (code) do update set name = excluded.name, description = excluded.description,
         monthly_paise = excluded.monthly_paise, annual_paise = excluded.annual_paise,
         entitlements = excluded.entitlements, sort = excluded.sort`,
      [p.code, p.name, p.description, p.monthly_paise, p.annual_paise, JSON.stringify(p.entitlements), p.sort],
    );
  }
  for (const r of SEED_RATE_CARDS) {
    const exists = await db.query("select 1 from rate_cards where country=$1 and category=$2 and effective_from=$3", [r.country, r.category, r.effective_from]);
    if (!exists.rowCount)
      await db.query("insert into rate_cards (country, category, rate_micro, tax_bps, effective_from, source) values ($1,$2,$3,$4,$5,$6)", [
        r.country,
        r.category,
        r.rate_micro,
        r.tax_bps,
        r.effective_from,
        r.source,
      ]);
  }
}
