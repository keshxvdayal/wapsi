"use client";
import { Notice, ProgressRing, Skeleton, Switch, useToast } from "@wapsi/ui";
import { Gift, Minus, Plus, Receipt, Share2, Stamp, Undo2 } from "lucide-react";
import { useParams } from "next/navigation";
import { useState } from "react";
import { api, errorMessage, istDate, LocaleToggle, rupees, useApi, useLocale } from "@/lib/client";

interface Wallet {
  restaurant: string;
  firstName: string | null;
  unit: "points" | "stamps" | "paise" | null;
  balance: number;
  balanceValuePaise: number;
  next: { label: string; needed: number; progressPct: number } | null;
  activity: { kind: string; units: number; created_at: string }[];
  marketingConsent: boolean;
  referral: { code: string; url: string; friendBonus: number; yourBonus: number } | null;
}

const KIND: Record<string, [string, React.ReactNode]> = {
  earn: ["Visit", <Receipt key="e" className="size-4" />],
  bonus: ["Bonus", <Gift key="b" className="size-4" />],
  redeem: ["Reward used", <Minus key="r" className="size-4" />],
  expire: ["Expired", <Minus key="x" className="size-4" />],
  reverse: ["Refund", <Undo2 key="v" className="size-4" />],
  adjust: ["Adjustment", <Plus key="a" className="size-4" />],
};

export default function WalletPage() {
  const { t } = useLocale();
  const toast = useToast();
  const { token } = useParams<{ token: string }>();
  const w = useApi<Wallet>(`/public/wallet/${token}`, [token]);
  const [saving, setSaving] = useState(false);
  if (w.error)
    return (
      <main id="main" className="mx-auto max-w-md p-4">
        <Notice tone="bad">{errorMessage(w.error)}</Notice>
      </main>
    );
  if (!w.data)
    return (
      <main id="main" className="mx-auto flex max-w-md flex-col gap-4 p-4">
        <Skeleton className="h-56 rounded-3xl" />
        <Skeleton className="h-40 rounded-2xl" />
      </main>
    );
  const d = w.data;
  const restaurant = d.restaurant.replace(" (DEMO)", "");
  const fmt = (n: number) => (d.unit === "paise" ? rupees(n) : `${n.toLocaleString("en-IN")}`);
  const unitWord = d.unit === "paise" ? "" : d.unit === "stamps" ? "stamps" : "points";

  async function toggleOffers() {
    setSaving(true);
    try {
      await api.post(`/public/wallet/${token}/consent`, { whatsappMarketing: !d.marketingConsent });
      await w.reload();
    } finally {
      setSaving(false);
    }
  }

  async function share() {
    if (!d.referral) return;
    const text = `I get rewards at ${restaurant}. Join with my link and get ${d.referral.friendBonus} bonus ${unitWord}: ${d.referral.url}`;
    if (navigator.share) await navigator.share({ title: restaurant, text }).catch(() => {});
    else {
      await navigator.clipboard.writeText(text);
      toast("good", "Invite copied. Paste it in WhatsApp.");
    }
  }

  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 bg-stone-100 p-4">
      <header className="flex items-center justify-between">
        <span className="text-sm font-medium text-stone-600">{d.firstName ? `Hi ${d.firstName}` : "Your rewards"}</span>
        <LocaleToggle />
      </header>

      <section className="relative overflow-hidden rounded-3xl bg-linear-to-br from-brand-600 via-brand-700 to-cocoa-900 p-6 text-white shadow-xl">
        <div className="absolute -top-16 -right-16 size-48 rounded-full bg-white/10" />
        <div className="absolute -bottom-20 -left-10 size-40 rounded-full bg-saffron-400/20" />
        <div className="relative flex items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold tracking-widest text-white/70 uppercase">{restaurant}</div>
            <div className="mt-4 text-xs text-white/70">{t("wallet.balance")}</div>
            <div className="text-5xl font-bold tracking-tight tabular-nums">{fmt(d.balance)}</div>
            <div className="text-sm text-white/80">
              {unitWord}
              {d.unit === "points" && d.balanceValuePaise > 0 && ` · worth ${rupees(d.balanceValuePaise)}`}
            </div>
          </div>
          {d.next && (
            <div className="text-saffron-400">
              <ProgressRing value={d.next.progressPct} size={104} label="Progress to next reward">
                <span className="text-lg font-bold text-white">{d.next.progressPct}%</span>
              </ProgressRing>
            </div>
          )}
        </div>
        {d.unit === "stamps" && d.next && (
          <ol aria-label={`${d.balance} stamps collected`} className="relative mt-5 flex flex-wrap gap-2">
            {Array.from({ length: Math.min(12, d.next.needed > 0 ? d.balance + d.next.needed : Math.max(d.balance, 1)) }, (_, i) => (
              <li key={i} className={`flex size-10 items-center justify-center rounded-full ${i < d.balance ? "bg-white text-brand-700 shadow-md" : "border-2 border-dashed border-white/40 text-white/40"}`}>
                {i < d.balance ? <Stamp className="size-5" /> : <span className="text-xs font-semibold">{i + 1}</span>}
              </li>
            ))}
          </ol>
        )}
        {d.next && (
          <div className="relative mt-5 rounded-xl bg-white/10 px-4 py-3 text-sm backdrop-blur">
            {d.next.needed === 0 ? (
              <span>
                🎉 You can claim <strong>{d.next.label}</strong> on your next visit. Just tell the staff.
              </span>
            ) : (
              <span>
                <strong>
                  {fmt(d.next.needed)} {unitWord}
                </strong>{" "}
                more for {d.next.label}
              </span>
            )}
          </div>
        )}
      </section>

      {d.referral && (
        <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-stone-200">
          <div className="flex items-start gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-saffron-400/20 text-amber-700">
              <Gift className="size-5" />
            </span>
            <div className="flex-1">
              <h2 className="font-semibold">Invite a friend</h2>
              <p className="text-sm text-stone-600">
                They get {d.referral.friendBonus} {unitWord}, you get {d.referral.yourBonus} when they visit.
              </p>
            </div>
          </div>
          <button onClick={share} className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-600 font-medium text-white hover:bg-brand-700">
            <Share2 className="size-4" /> Share my invite
          </button>
          <p className="mt-2 text-center text-xs text-stone-500">Your code: {d.referral.code}</p>
        </section>
      )}

      <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-stone-200">
        <h2 className="mb-2 font-semibold">Activity</h2>
        {d.activity.length === 0 ? (
          <p className="text-sm text-stone-500">Nothing yet.</p>
        ) : (
          <ul className="divide-y divide-stone-100">
            {d.activity.map((a, i) => (
              <li key={i} className="flex items-center gap-3 py-2.5 text-sm">
                <span className="flex size-8 items-center justify-center rounded-full bg-stone-100 text-stone-600">{KIND[a.kind]?.[1]}</span>
                <span className="flex-1">
                  <span className="block font-medium">{KIND[a.kind]?.[0] ?? a.kind}</span>
                  <span className="text-xs text-stone-500">{istDate(a.created_at)}</span>
                </span>
                <span className={`font-semibold tabular-nums ${a.units < 0 ? "text-stone-500" : "text-emerald-700"}`}>
                  {a.units > 0 ? "+" : "−"}
                  {fmt(Math.abs(a.units))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-stone-200">
        <Switch checked={d.marketingConsent} disabled={saving} onChange={toggleOffers} label="Send me occasional offers" description="On WhatsApp. Reply STOP anytime to stop all messages." />
      </section>
      <p className="pb-6 text-center text-xs text-stone-500">You can ask {restaurant} to delete your data at any time.</p>
    </main>
  );
}
