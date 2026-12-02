"use client";
import { Button, Field, Input, Notice } from "@wapsi/ui";
import { ArrowLeft, BarChart3, IndianRupee, Mail, ShieldCheck, Smartphone } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, errorMessage, LocaleToggle, useLocale } from "@/lib/client";

const POINTS = [
  { icon: <BarChart3 className="size-5" />, title: "See what really works", body: "Every message keeps a test group, so you see visits it caused, not guesses." },
  { icon: <IndianRupee className="size-5" />, title: "No surprise message bills", body: "Cost shown before sending. A monthly cap that can't be crossed." },
  { icon: <ShieldCheck className="size-5" />, title: "Your data, your number", body: "Export everything on any plan. Your WhatsApp number stays yours." },
];

export default function LoginPage() {
  const { t } = useLocale();
  const router = useRouter();
  const [target, setTarget] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isEmail = target.includes("@");
  const body = () => (isEmail ? { email: target.trim() } : { phone: target.trim() });

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ devCode?: string }>("/auth/otp/request", body());
      setSent(true);
      setDevCode(r.devCode ?? null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ memberships: { role: string }[] }>("/auth/otp/verify", { ...body(), code });
      router.replace(!r.memberships.length ? "/onboarding" : r.memberships[0]!.role === "cashier" ? "/counter" : "/app");
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <main id="main" className="grid min-h-dvh lg:grid-cols-2">
      <section className="relative hidden overflow-hidden bg-linear-to-br from-brand-700 via-brand-800 to-brand-950 p-12 text-white lg:flex lg:flex-col">
        <div className="absolute -top-24 -right-24 size-96 rounded-full bg-white/5" />
        <div className="absolute bottom-0 left-1/3 size-72 rounded-full bg-saffron-400/10 blur-3xl" />
        <div className="relative flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-xl bg-white text-lg font-bold text-brand-800">W</span>
          <span className="text-lg font-semibold">Wapsi</span>
        </div>
        <div className="relative mt-auto max-w-md">
          <h1 className="text-4xl leading-tight font-semibold tracking-tight">More regulars. Numbers you can trust.</h1>
          <p className="mt-3 text-white/75">Loyalty, WhatsApp and feedback for restaurants, on top of any POS.</p>
          <ul className="mt-10 flex flex-col gap-5">
            {POINTS.map((p) => (
              <li key={p.title} className="flex gap-4">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white/10">{p.icon}</span>
                <span>
                  <span className="block font-medium">{p.title}</span>
                  <span className="text-sm text-white/70">{p.body}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="flex flex-col p-6 sm:p-10">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2 lg:invisible">
            <span className="flex size-8 items-center justify-center rounded-lg bg-brand-600 text-sm font-bold text-white">W</span>
            <span className="font-semibold">Wapsi</span>
          </span>
          <LocaleToggle />
        </div>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
          <h2 className="text-2xl font-semibold tracking-tight">{sent ? "Check your code" : t("login.title")}</h2>
          <p className="mt-1 text-sm text-stone-600">{sent ? `We sent a 6-digit code to ${target}.` : t("login.subtitle")}</p>
          {!sent ? (
            <form onSubmit={send} className="mt-8 flex flex-col gap-4">
              <Field label={t("login.emailOrPhone")} htmlFor="target">
                <Input id="target" autoComplete="username" value={target} onChange={(e) => setTarget(e.target.value)} required placeholder="you@restaurant.in or 98765 43210" icon={isEmail ? <Mail className="size-4" /> : <Smartphone className="size-4" />} className="h-11" />
              </Field>
              {error && <Notice tone="bad">{error}</Notice>}
              <Button size="lg" loading={busy} disabled={!target}>
                {t("login.sendCode")}
              </Button>
              <p className="text-center text-xs text-stone-500">New here? The same code creates your account. Free plan, no card.</p>
            </form>
          ) : (
            <form onSubmit={verify} className="mt-8 flex flex-col gap-4">
              <Field label={t("login.code")} htmlFor="code">
                <Input id="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} required autoFocus className="h-14 text-center text-2xl tracking-[0.5em]" />
              </Field>
              {devCode && <Notice tone="warn" title="Demo mode">Your code is {devCode}. SMS and email delivery are being connected; once live, the code arrives on your phone.</Notice>}
              {error && <Notice tone="bad">{error}</Notice>}
              <Button size="lg" loading={busy} disabled={code.length !== 6}>
                {t("login.verify")}
              </Button>
              <Button type="button" variant="ghost" icon={<ArrowLeft className="size-4" />} onClick={() => setSent(false)}>
                Use a different email or number
              </Button>
            </form>
          )}
        </div>
        <p className="text-center text-xs text-stone-400">Demo: run the demo seed and sign in as demo@wapsi.example</p>
      </section>
    </main>
  );
}
