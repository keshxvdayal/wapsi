"use client";
import type { ProgramRules, ProgramTemplate } from "@wapsi/loyalty-engine";
import { PROGRAM_TEMPLATES, simulate } from "@wapsi/loyalty-engine";
import { Button, cx, Field, Input, Notice, Select } from "@wapsi/ui";
import { ArrowLeft, Beer, Cake, Check, Coffee, CupSoda, IceCreamCone, Rocket, Sandwich, UtensilsCrossed, Wine } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ProgramEditor } from "@/components/ProgramEditor";
import { api, errorMessage, LocaleToggle, useLocale } from "@/lib/client";

const STATES: [string, string][] = [
  ["29", "Karnataka"], ["27", "Maharashtra"], ["07", "Delhi"], ["33", "Tamil Nadu"], ["36", "Telangana"], ["32", "Kerala"], ["24", "Gujarat"], ["09", "Uttar Pradesh"], ["19", "West Bengal"], ["08", "Rajasthan"], ["06", "Haryana"], ["03", "Punjab"], ["30", "Goa"], ["23", "Madhya Pradesh"], ["21", "Odisha"],
];
const ICONS: Record<string, React.ReactNode> = {
  cafe: <Coffee className="size-6" />,
  qsr: <Sandwich className="size-6" />,
  casual_dining: <UtensilsCrossed className="size-6" />,
  fine_dining: <Wine className="size-6" />,
  bar: <Beer className="size-6" />,
  bakery: <Cake className="size-6" />,
  dessert: <IceCreamCone className="size-6" />,
};

/** Signup → restaurant → template → numbers → live. Target: under 10 minutes, no help needed. */
export default function Onboarding() {
  const { t } = useLocale();
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [org, setOrg] = useState({ name: "", city: "", stateCode: "29" });
  const [ids, setIds] = useState<{ brandId: string; outletId: string } | null>(null);
  const [template, setTemplate] = useState<ProgramTemplate | null>(null);
  const [rules, setRules] = useState<ProgramRules | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started] = useState(() => Date.now());

  useEffect(() => {
    api.get<{ tenantId: string | null }>("/me").then(
      (m) => {
        if (m.tenantId) router.replace("/app");
      },
      () => router.replace("/login"),
    );
  }, [router]);

  async function createOrg(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setIds(await api.post<{ brandId: string; outletId: string }>("/orgs", { name: org.name, city: org.city, stateCode: org.stateCode }));
      setStep(2);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    if (!ids || !template || !rules) return;
    setBusy(true);
    setError(null);
    try {
      const p = await api.post<{ id: string }>("/programs", { brandId: ids.brandId, templateId: template.id, name: `${org.name} Rewards` });
      await api.put(`/programs/${p.id}`, { rules });
      await api.post(`/programs/${p.id}/publish`, {});
      router.replace(`/app?welcome=1&minutes=${((Date.now() - started) / 60000).toFixed(1)}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const steps = [t("onboard.step1"), t("onboard.step2"), t("onboard.step3")];
  return (
    <div className="min-h-dvh bg-stone-50">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <span className="flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-lg bg-brand-600 text-sm font-bold text-white">W</span>
            <span className="font-semibold">Wapsi</span>
          </span>
          <ol className="hidden items-center gap-2 text-sm sm:flex" aria-label="Progress">
            {steps.map((s, i) => (
              <li key={s} className="flex items-center gap-2">
                <span aria-current={step === i + 1 ? "step" : undefined} className={cx("flex items-center gap-2 rounded-full py-1 pr-3 pl-1 font-medium", step === i + 1 ? "bg-brand-600 text-white" : step > i + 1 ? "text-brand-700" : "text-stone-400")}>
                  <span className={cx("flex size-6 items-center justify-center rounded-full text-xs", step === i + 1 ? "bg-white/20" : step > i + 1 ? "bg-brand-100" : "bg-stone-100")}>{step > i + 1 ? <Check className="size-3.5" /> : i + 1}</span>
                  {s}
                </span>
                {i < 2 && <span className="h-px w-6 bg-stone-300" />}
              </li>
            ))}
          </ol>
          <LocaleToggle />
        </div>
      </header>

      <main id="main" className="mx-auto max-w-6xl px-4 py-10">
        {error && (
          <div className="mb-4">
            <Notice tone="bad">{error}</Notice>
          </div>
        )}
        {step === 1 && (
          <div className="mx-auto max-w-lg">
            <h1 className="text-3xl font-semibold tracking-tight">{t("onboard.title")}</h1>
            <p className="mt-2 text-stone-600">Three quick steps. You can change everything later.</p>
            <form onSubmit={createOrg} className="mt-8 flex flex-col gap-4 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-stone-200">
              <Field label="Restaurant name" htmlFor="name">
                <Input id="name" required value={org.name} onChange={(e) => setOrg({ ...org, name: e.target.value })} placeholder="e.g. Chai & Crumbs" className="h-11" autoFocus />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="City" htmlFor="city">
                  <Input id="city" value={org.city} onChange={(e) => setOrg({ ...org, city: e.target.value })} />
                </Field>
                <Field label="State" hint="For GST on invoices" htmlFor="state">
                  <Select id="state" value={org.stateCode} onChange={(e) => setOrg({ ...org, stateCode: e.target.value })}>
                    {STATES.map(([c, n]) => (
                      <option key={c} value={c}>
                        {n}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Button size="lg" loading={busy} disabled={!org.name} className="mt-2">
                {t("common.continue")}
              </Button>
            </form>
          </div>
        )}

        {step === 2 && (
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">What kind of place is {org.name}?</h1>
            <p className="mt-2 text-stone-600">Pick the closest starting point. Every number is editable on the next step.</p>
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {PROGRAM_TEMPLATES.map((tpl) => {
                const s = simulate(tpl.rules, { billPaise: tpl.rules.kind === "cashback" ? 300000 : 60000 });
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      setTemplate(tpl);
                      setRules(structuredClone(tpl.rules));
                      setStep(3);
                    }}
                    className="group flex flex-col rounded-2xl bg-white p-5 text-left shadow-sm ring-1 ring-stone-200 transition hover:-translate-y-0.5 hover:shadow-md hover:ring-brand-400 focus-visible:outline-2 focus-visible:outline-brand-600"
                  >
                    <span className="flex size-12 items-center justify-center rounded-xl bg-brand-50 text-brand-600 group-hover:bg-brand-600 group-hover:text-white">{ICONS[tpl.id] ?? <CupSoda className="size-6" />}</span>
                    <span className="mt-4 font-semibold">{tpl.name}</span>
                    <span className="mt-1 flex-1 text-sm text-stone-600">{tpl.description}</span>
                    <span className="mt-4 rounded-lg bg-stone-50 px-3 py-2 text-xs text-stone-600">{s.headline}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {step === 3 && rules && (
          <div className="pb-24">
            <h1 className="text-3xl font-semibold tracking-tight">Check the numbers</h1>
            <p className="mt-2 mb-8 text-stone-600">Try a bill on the right to see exactly what guests get, and what it costs you.</p>
            <ProgramEditor rules={rules} onChange={setRules} restaurant={org.name} />
            <div className="fixed inset-x-0 bottom-0 z-20 border-t border-stone-200 bg-white/95 backdrop-blur">
              <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
                <Button variant="secondary" icon={<ArrowLeft className="size-4" />} onClick={() => setStep(2)}>
                  {t("common.back")}
                </Button>
                <p className="hidden text-sm text-stone-600 sm:block">You can change anything later. Points already earned never change.</p>
                <Button size="lg" onClick={publish} loading={busy} icon={<Rocket className="size-4" />}>
                  {t("onboard.publish")}
                </Button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
