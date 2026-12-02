"use client";
import { Button, Checkbox, Field, Input, Notice, Skeleton } from "@wapsi/ui";
import { Gift, Lock } from "lucide-react";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { api, errorMessage, LocaleToggle, useApi, useLocale } from "@/lib/client";

function JoinInner() {
  const { t } = useLocale();
  const { token } = useParams<{ token: string }>();
  const ref = useSearchParams().get("ref") ?? undefined;
  const info = useApi<{ restaurant: string; outlet: string; signupBonus: number; notice: string }>(`/public/join/${token}`, [token]);
  const [f, setF] = useState({ phone: "", name: "", birthday: "", agree: false, marketing: false });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const bd = /^\d{4}-\d{2}-\d{2}$/.test(f.birthday) ? f.birthday.slice(5) : undefined;
      const r = await api.post<{ walletUrl: string }>(`/public/join/${token}`, { phone: f.phone, name: f.name || undefined, birthday: bd, acceptRewardsMessages: true, marketing: f.marketing, ...(ref ? { ref } : {}) });
      window.location.href = new URL(r.walletUrl).pathname;
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  if (info.error)
    return (
      <main id="main" className="mx-auto max-w-md p-4">
        <Notice tone="bad">{errorMessage(info.error)}</Notice>
      </main>
    );
  const restaurant = info.data?.restaurant.replace(" (DEMO)", "");
  return (
    <main id="main" className="min-h-dvh bg-stone-100">
      <div className="bg-linear-to-br from-brand-600 to-cocoa-900 px-4 pt-6 pb-20 text-white">
        <div className="mx-auto flex max-w-md items-center justify-between">
          <span className="text-xs font-semibold tracking-widest text-white/70 uppercase">{info.data?.outlet}</span>
          <div className="[&_button]:text-white">
            <LocaleToggle />
          </div>
        </div>
        <div className="mx-auto mt-6 max-w-md">
          {info.data ? <h1 className="font-display text-6xl">{restaurant}</h1> : <Skeleton className="h-9 w-48 bg-white/20" />}
          <p className="mt-1 text-white/85">{t("join.title")}: earn on every visit. No app needed.</p>
        </div>
      </div>
      <div className="mx-auto -mt-14 max-w-md px-4 pb-10">
        <form onSubmit={submit} className="flex flex-col gap-4 rounded-2xl bg-white p-5 shadow-lg ring-1 ring-stone-200">
          {info.data && info.data.signupBonus > 0 && (
            <div className="flex items-center gap-3 rounded-xl bg-saffron-400/15 p-3 text-sm text-amber-900">
              <Gift className="size-5 shrink-0" />
              <span>
                Join now and get <strong>{info.data.signupBonus} bonus</strong> on your first day{ref ? ", plus a friend's welcome gift" : ""}.
              </span>
            </div>
          )}
          <Field label="Mobile number" htmlFor="p">
            <Input id="p" type="tel" inputMode="numeric" autoComplete="tel-national" required value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="98765 43210" className="h-12 text-lg" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="First name" htmlFor="n">
              <Input id="n" autoComplete="given-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
            </Field>
            <Field label="Birthday" hint="For a treat" htmlFor="b">
              <Input id="b" type="date" value={f.birthday} onChange={(e) => setF({ ...f, birthday: e.target.value })} />
            </Field>
          </div>
          <div className="flex flex-col gap-3 rounded-xl bg-stone-50 p-3">
            <Checkbox checked={f.agree} onChange={(v) => setF({ ...f, agree: v })} label="Send my reward updates on WhatsApp" description="Required to join" />
            <Checkbox checked={f.marketing} onChange={(v) => setF({ ...f, marketing: v })} label="Also send occasional offers" description="Optional. Reply STOP anytime." />
          </div>
          <p className="flex gap-2 text-xs text-stone-500">
            <Lock className="mt-0.5 size-3.5 shrink-0" /> {info.data?.notice}
          </p>
          {error && <Notice tone="bad">{error}</Notice>}
          <Button size="lg" loading={busy} disabled={!f.agree || !f.phone} className="h-12">
            Join rewards
          </Button>
        </form>
      </div>
    </main>
  );
}

export default function Join() {
  return (
    <Suspense>
      <JoinInner />
    </Suspense>
  );
}
