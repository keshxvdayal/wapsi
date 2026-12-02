"use client";
/**
 * Scan-to-collect (guest side). Staff show a one-time QR on the counter screen for this bill;
 * the guest scans it, enters their number and the stamp/points land on their card.
 * First-timers are asked for consent here; returning guests just type their number.
 */
import { Button, Checkbox, Field, Input, Notice, Skeleton } from "@wapsi/ui";
import { CheckCircle2, Clock, Lock, Stamp } from "lucide-react";
import { useParams } from "next/navigation";
import { useState } from "react";
import { ApiError, api, errorMessage, LocaleToggle, rupees, useApi, useLocale } from "@/lib/client";

interface Info {
  restaurant: string;
  outlet: string;
  totalPaise: number;
  static: boolean;
  unit: "points" | "stamps" | "paise" | null;
  stampsPerVisit: number | null;
  signupBonus: number;
  expired: boolean;
  used: boolean;
  notice: string;
}
interface Result {
  walletUrl: string;
  earned: number;
  bonus: number;
  balance: number | null;
  held: string | null;
  alreadyClaimed: boolean;
}

export default function Collect() {
  const { t } = useLocale();
  const { token } = useParams<{ token: string }>();
  const info = useApi<Info>(`/public/claim/${token}`, [token]);
  const [f, setF] = useState({ phone: "", name: "", agree: false, marketing: false });
  const [needsConsent, setNeedsConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Result | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = needsConsent ? { phone: f.phone, name: f.name || undefined, acceptRewardsMessages: f.agree, marketing: f.marketing } : { phone: f.phone };
      setDone(await api.post<Result>(`/public/claim/${token}`, body));
    } catch (err) {
      if (err instanceof ApiError && err.code === "consent_required") setNeedsConsent(true);
      else setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const d = info.data;
  const restaurant = d?.restaurant.replace(" (DEMO)", "");
  const word = d?.unit === "stamps" ? (n: number) => `${n} ${t("collect.stamp")}${n === 1 ? "" : "s"}` : d?.unit === "paise" ? (n: number) => rupees(n) : (n: number) => `${n} points`;
  const what = d?.unit === "stamps" ? word(d.stampsPerVisit ?? 1) : "your points";

  return (
    <main id="main" className="min-h-dvh bg-stone-100">
      <div className="bg-linear-to-br from-brand-600 to-cocoa-900 px-4 pt-6 pb-20 text-white">
        <div className="mx-auto flex max-w-md items-center justify-between">
          <span className="eyebrow text-white/70">{d?.outlet}</span>
          <div className="[&_button]:text-white">
            <LocaleToggle />
          </div>
        </div>
        <div className="mx-auto mt-6 max-w-md">
          {d ? <h1 className="font-display text-6xl">{restaurant}</h1> : <Skeleton className="h-12 w-48 bg-white/20" />}
          <p className="mt-1 text-white/85">{d ? (d.static ? t("collect.title") : `${t("collect.title")}: ${rupees(d.totalPaise)} bill`) : " "}</p>
        </div>
      </div>

      <div className="mx-auto -mt-14 max-w-md px-4 pb-10">
        <div className="rounded-2xl bg-white p-5 shadow-lg ring-1 ring-stone-200">
          {info.error ? (
            <Notice tone="bad">{errorMessage(info.error)}</Notice>
          ) : !d ? (
            <Skeleton className="h-40" />
          ) : done ? (
            <div className="py-4 text-center">
              {done.held ? (
                <>
                  <span className="mx-auto flex size-16 items-center justify-center rounded-full bg-amber-100 text-amber-700">
                    <Clock className="size-8" />
                  </span>
                  <h2 className="font-display mt-4 text-5xl">Almost there</h2>
                  <p className="mt-1 text-stone-600">You collected very recently, so the team will confirm this one. It'll appear on your card once they do.</p>
                </>
              ) : (
                <>
                  <span className="animate-rise mx-auto flex size-20 items-center justify-center rounded-full bg-brand-600 text-white shadow-lift">
                    {d.unit === "stamps" ? <Stamp className="size-10" /> : <CheckCircle2 className="size-10" />}
                  </span>
                  <h2 className="font-display mt-4 text-5xl">{done.alreadyClaimed ? "Already collected" : `+${word(done.earned + done.bonus)}`}</h2>
                  <p className="mt-1 text-stone-600">
                    {done.alreadyClaimed ? "This one is already on your card." : t("collect.done")}
                    {done.bonus > 0 && !done.alreadyClaimed && ` (including ${word(done.bonus)} welcome bonus)`}
                    {done.balance !== null && `. You now have ${word(done.balance)}.`}
                  </p>
                </>
              )}
              <Button size="lg" className="mt-6 w-full" onClick={() => (window.location.href = new URL(done.walletUrl).pathname)}>
                Open my card
              </Button>
            </div>
          ) : d.used ? (
            <Notice tone="warn" title="This QR code has been used">If it was you, it's already on your card. Otherwise, ask the staff to show a new one.</Notice>
          ) : d.expired ? (
            <Notice tone="warn" title="This QR code has expired">Ask the staff to show a new one.</Notice>
          ) : (
            <form onSubmit={submit} className="flex flex-col gap-4">
              <div className="flex items-center gap-3 rounded-xl bg-brand-50 p-3 text-sm text-brand-900 ring-1 ring-brand-100">
                <Stamp className="size-5 shrink-0" />
                <span>
                  Enter your number to collect <strong>{what}</strong> for this visit.
                </span>
              </div>
              <Field label="Mobile number" htmlFor="p">
                <Input id="p" type="tel" inputMode="numeric" autoComplete="tel-national" required autoFocus value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="98765 43210" className="h-12 text-lg" />
              </Field>
              {needsConsent && (
                <>
                  <Notice tone="info" title="First time here? Welcome!">
                    Join rewards to collect{d.signupBonus > 0 ? `, plus ${word(d.signupBonus)} welcome bonus` : ""}.
                  </Notice>
                  <Field label="First name (optional)" htmlFor="n">
                    <Input id="n" autoComplete="given-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
                  </Field>
                  <div className="flex flex-col gap-3 rounded-xl bg-stone-50 p-3">
                    <Checkbox checked={f.agree} onChange={(v) => setF({ ...f, agree: v })} label="Send my reward updates on WhatsApp" description="Required to join" />
                    <Checkbox checked={f.marketing} onChange={(v) => setF({ ...f, marketing: v })} label="Also send occasional offers" description="Optional. Reply STOP anytime." />
                  </div>
                  <p className="flex gap-2 text-xs text-stone-500">
                    <Lock className="mt-0.5 size-3.5 shrink-0" /> {d.notice}
                  </p>
                </>
              )}
              {error && <Notice tone="bad">{error}</Notice>}
              <Button size="lg" loading={busy} disabled={!f.phone || (needsConsent && !f.agree)} className="h-12">
                {needsConsent ? "Join and collect" : t("collect.button")}
              </Button>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
