import { Notice } from "@wapsi/ui";
import { Check, Minus } from "lucide-react";
import type { Metadata } from "next";
import { TotalCostCalculator } from "@/components/Calculators";
import { APP_URL, getPlans, getRateCards, ratesFrom } from "@/lib/data";

export const metadata: Metadata = { title: "Pricing", description: "Every price, including what WhatsApp messages cost. Monthly billing, no lock-in, full data export on every plan." };
export const revalidate = 300;

const rs = (paise: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(paise / 100);

const FEATURE_ROWS: [string, string][] = [
  ["maxOutlets", "Outlets"],
  ["maxActiveGuests", "Active guests (visited in last 90 days)"],
  ["journeys", "Welcome, birthday and win-back automations"],
  ["campaigns", "WhatsApp campaigns with cost cap and test group"],
  ["liftReports", "Proof reports (visits a message caused)"],
  ["csvImport", "CSV import"],
  ["apiAccess", "API keys"],
  ["dataExport", "Full data export"],
];

const INCLUDED = ["Rewards program builder and simulator", "Counter screen for staff", "Table QR join and feedback", "Guest segments", "Referrals", "Unlimited staff accounts"];

export default async function Pricing() {
  const [plans, cards] = await Promise.all([getPlans(), getRateCards()]);
  const rates = ratesFrom(cards);
  return (
    <div>
      <section className="mx-auto max-w-6xl px-4 pt-16 pb-10 text-center sm:px-6">
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">Simple, honest pricing</h1>
        <p className="mx-auto mt-4 max-w-2xl text-lg text-stone-600">Per outlet, per month, before 18% GST. Pay monthly with no lock-in, or yearly and get two months free. Message costs are shown below too, because they&apos;re usually the bigger number.</p>
      </section>

      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        {!plans ? (
          <Notice tone="warn">Prices couldn&apos;t be loaded right now. Please refresh in a minute.</Notice>
        ) : (
          <div className="grid gap-5 lg:grid-cols-4">
            {plans.map((p) => {
              const featured = p.code === "core";
              return (
                <div key={p.code} className={`relative flex flex-col rounded-2xl p-6 ${featured ? "bg-brand-950 text-white shadow-xl" : "bg-white ring-1 ring-stone-200"}`}>
                  {featured && <span className="absolute -top-3 left-6 rounded-full bg-amber-400 px-3 py-0.5 text-xs font-semibold text-amber-950">Recommended</span>}
                  <h2 className="text-lg font-semibold">{p.name}</h2>
                  <p className={`mt-1 min-h-10 text-sm ${featured ? "text-white/70" : "text-stone-600"}`}>{p.description}</p>
                  <div className="mt-5">
                    <span className="text-4xl font-semibold tracking-tight">{rs(p.monthly_paise)}</span>
                    <span className={featured ? "text-white/60" : "text-stone-500"}> /outlet/mo</span>
                  </div>
                  <div className={`mt-1 text-sm ${featured ? "text-white/60" : "text-stone-500"}`}>{p.annual_paise > 0 ? `or ${rs(p.annual_paise)} /outlet/year` : "Free forever"}</div>
                  <a href={`${APP_URL}/login`} className={`mt-6 inline-flex h-11 items-center justify-center rounded-xl font-medium ${featured ? "bg-white text-brand-900 hover:bg-brand-50" : "bg-brand-600 text-white hover:bg-brand-700"}`}>
                    {p.monthly_paise === 0 ? "Start free" : `Start on ${p.name}`}
                  </a>
                </div>
              );
            })}
            <div className="flex flex-col rounded-2xl border-2 border-dashed border-stone-300 p-6">
              <h2 className="text-lg font-semibold">Chains</h2>
              <p className="mt-1 text-sm text-stone-600">Volume pricing for 10+ outlets. Same features, same honesty about message costs.</p>
              <div className="mt-auto pt-6 text-sm text-stone-500">Talk to us when you sign up.</div>
            </div>
          </div>
        )}
        <div className="mt-8 rounded-2xl bg-stone-50 p-6 ring-1 ring-stone-200">
          <div className="text-sm font-medium">Every plan includes</div>
          <ul className="mt-3 grid gap-2 text-sm text-stone-700 sm:grid-cols-2 lg:grid-cols-3">
            {INCLUDED.map((x) => (
              <li key={x} className="flex items-center gap-2">
                <Check className="size-4 text-brand-600" /> {x}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {plans && (
        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <h2 className="text-2xl font-semibold tracking-tight">Compare plans</h2>
          <div className="mt-6 overflow-x-auto rounded-2xl ring-1 ring-stone-200">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">What each plan includes</caption>
              <thead className="bg-stone-50">
                <tr>
                  <th className="p-4 font-medium text-stone-500">Feature</th>
                  {plans.map((p) => (
                    <th key={p.code} className="p-4 font-semibold">
                      {p.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {FEATURE_ROWS.map(([key, label]) => (
                  <tr key={key}>
                    <td className="p-4 text-stone-700">{label}</td>
                    {plans.map((p) => {
                      const v = p.entitlements[key];
                      return (
                        <td key={p.code} className="p-4">
                          {v === true ? <Check className="size-5 text-brand-600" aria-label="Included" /> : v === false ? <Minus className="size-5 text-stone-300" aria-label="Not included" /> : v === null || v === undefined ? "Unlimited" : Number(v).toLocaleString("en-IN")}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="border-t border-stone-200 bg-stone-50">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-6 lg:grid-cols-[1fr_1.4fr]">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">What WhatsApp messages cost</h2>
            <p className="mt-3 text-stone-600">Meta charges for every message sent from your WhatsApp Business number. We pass that through at Meta&apos;s rate with no markup, plus GST, and update our rate table when Meta changes it.</p>
            {cards && cards.length > 0 ? (
              <ul className="mt-6 space-y-3">
                {cards
                  .filter((c) => c.country === "IN")
                  .map((c) => (
                    <li key={c.category} className="rounded-xl bg-white p-4 ring-1 ring-stone-200">
                      <div className="flex items-baseline justify-between">
                        <span className="font-medium capitalize">{c.category}</span>
                        <span className="text-xl font-semibold">₹{(c.rateMicro / 1e6).toFixed(4)}</span>
                      </div>
                      <div className="mt-1 text-xs text-stone-500">per message + GST · {c.source}</div>
                    </li>
                  ))}
              </ul>
            ) : (
              <div className="mt-4">
                <Notice tone="warn">Message rates couldn&apos;t be loaded right now.</Notice>
              </div>
            )}
          </div>
          {plans && <TotalCostCalculator rates={rates} plans={plans} />}
        </div>
      </section>

      <section className="mx-auto grid max-w-6xl gap-6 px-4 py-16 sm:px-6 md:grid-cols-3">
        {[
          ["Cancel any time", "Monthly plans can be cancelled whenever you like. You keep access until the end of the month, then move to Free. Nothing is deleted."],
          ["Refunds", "Annual-plan refund terms will be published here before annual billing opens."],
          ["Your data", "Every plan, including Free, can download every guest, bill, point and message as CSV. We never sell or share guest data."],
        ].map(([t, b]) => (
          <div key={t}>
            <h3 className="font-semibold">{t}</h3>
            <p className="mt-2 text-sm text-stone-600">{b}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
