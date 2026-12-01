"use client";
import { Badge, Button, Card, Checkbox, cx, Field, Input, Notice, PageHeader, Skeleton, useToast } from "@wapsi/ui";
import { ArrowLeft, ArrowRight, Check, CircleDollarSign, FlaskConical, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { PhonePreview } from "@/components/PhonePreview";
import { api, errorMessage, microRupees, rupees, SEGMENT_COLORS, useApi } from "@/lib/client";
import { useSession } from "@/lib/session";

interface Template { id: string; name: string; category: string; status: string; body: string; language: string }
interface Estimate {
  counts: { audience: number; control: number; noConsent: number; optedOut: number; frequencyCap: number; sendable: number };
  holdoutBps: number;
  holdoutWarning: string | null;
  category: string;
  cost: { messages: number; rateMicro: number; totalPaise: number; basePaise: number; taxPaise: number };
  rateSource: string;
  budget: { monthlyCapMicro: number; spentThisMonthMicro: number; remainingMicro: number; affordableMessages: number; willStopEarly: boolean };
}
interface Seg { key: string; label: string; description: string; guests: number; reachable: number }

type Audience = Record<string, string | number>;
const PRESETS: { key: string; label: string; description: string; audience: Audience }[] = [
  { key: "lapsed30", label: "Away 30+ days", description: "Haven't visited in a month", audience: { lastVisitDaysMin: 30 } },
  { key: "lapsed60", label: "Away 60+ days", description: "Haven't visited in two months", audience: { lastVisitDaysMin: 60 } },
  { key: "regulars", label: "Regulars", description: "5 or more visits", audience: { minVisits: 5 } },
  { key: "everyone", label: "Everyone", description: "All members who agreed to offers", audience: {} },
];

function NewCampaignInner() {
  const params = useSearchParams();
  const router = useRouter();
  const session = useSession();
  const toast = useToast();
  const tpl = useApi<{ templates: Template[] }>("/templates");
  const segs = useApi<{ segments: Seg[] }>("/segments");
  const approved = useMemo(() => tpl.data?.templates.filter((x) => x.status === "approved" && x.category !== "authentication") ?? [], [tpl.data]);
  const [step, setStep] = useState(1);
  const [aud, setAud] = useState<{ kind: "preset" | "segment"; key: string }>(() => (params.get("segment") ? { kind: "segment", key: params.get("segment")! } : { kind: "preset", key: params.get("preset") ?? "lapsed30" }));
  const [templateId, setTemplateId] = useState("");
  const [holdout, setHoldout] = useState(true);
  const [name, setName] = useState("");
  const [est, setEst] = useState<Estimate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);

  const audience: Audience = aud.kind === "segment" ? { segment: aud.key } : PRESETS.find((p) => p.key === aud.key)!.audience;
  const audLabel = aud.kind === "segment" ? (segs.data?.segments.find((s) => s.key === aud.key)?.label ?? aud.key) : PRESETS.find((p) => p.key === aud.key)!.label;

  useEffect(() => {
    if (!templateId && approved[0]) setTemplateId((approved.find((t) => t.category === "marketing" && t.language === "en") ?? approved.find((t) => t.category === "marketing") ?? approved[0]).id);
  }, [approved, templateId]);

  useEffect(() => {
    if (!templateId) return;
    setError(null);
    setEst(null);
    api.post<Estimate>("/campaigns/estimate", { templateId, audience, ...(holdout ? {} : { holdoutBps: 0 }) }).then(setEst, (e) => setError(errorMessage(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templateId, aud.kind, aud.key, holdout]);

  async function submit(send: boolean) {
    setBusy(true);
    setError(null);
    try {
      const c = await api.post<{ id: string }>("/campaigns", { name: name || audLabel, templateId, audience, ...(holdout ? {} : { holdoutBps: 0 }) });
      if (send) await api.post(`/campaigns/${c.id}/approve`);
      toast("good", send ? "Approved. Sending within your budget and quiet hours." : "Saved as draft");
      router.replace(`/app/campaigns/${c.id}`);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  const template = approved.find((x) => x.id === templateId);
  const preview = template ? template.body.replace("{{1}}", "Asha").replace("{{2}}", session.org.name.replace(" (DEMO)", "")) : "";
  const steps = ["Who", "Message", "Review"];

  return (
    <div>
      <Link href="/app/campaigns" className="mb-4 inline-flex items-center gap-1.5 text-sm text-stone-500 hover:text-stone-900">
        <ArrowLeft className="size-4" /> Campaigns
      </Link>
      <PageHeader title="New campaign" />
      <ol className="mb-6 flex items-center gap-2 text-sm" aria-label="Steps">
        {steps.map((s, i) => (
          <li key={s} className="flex items-center gap-2">
            <button onClick={() => i + 1 < step && setStep(i + 1)} aria-current={step === i + 1 ? "step" : undefined} className={cx("flex items-center gap-2 rounded-full py-1 pr-3 pl-1 font-medium", step === i + 1 ? "bg-brand-600 text-white" : step > i + 1 ? "bg-brand-50 text-brand-800" : "bg-stone-100 text-stone-500")}>
              <span className={cx("flex size-6 items-center justify-center rounded-full text-xs", step === i + 1 ? "bg-white/20" : step > i + 1 ? "bg-brand-600 text-white" : "bg-white")}>{step > i + 1 ? <Check className="size-3.5" /> : i + 1}</span>
              {s}
            </button>
            {i < steps.length - 1 && <span className="h-px w-6 bg-stone-300" />}
          </li>
        ))}
      </ol>
      {tpl.data && approved.length === 0 && (
        <div className="mb-4">
          <Notice tone="warn" title="You need an approved WhatsApp template first" action={<Link href="/app/settings?tab=whatsapp"><Button size="sm" variant="secondary">Set up</Button></Link>} />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div>
          {step === 1 && (
            <Card title="Who should get this?" description="Only guests who agreed to offers are messaged. Everyone else is skipped automatically.">
              <h3 className="mb-2 text-xs font-semibold tracking-wide text-stone-500 uppercase">Quick picks</h3>
              <div className="grid gap-2 sm:grid-cols-2">
                {PRESETS.map((p) => (
                  <button key={p.key} onClick={() => setAud({ kind: "preset", key: p.key })} className={cx("rounded-lg p-3 text-left ring-1 ring-inset", aud.kind === "preset" && aud.key === p.key ? "bg-brand-50 ring-2 ring-brand-600" : "ring-stone-200 hover:ring-stone-300")}>
                    <div className="text-sm font-medium">{p.label}</div>
                    <div className="text-xs text-stone-500">{p.description}</div>
                  </button>
                ))}
              </div>
              <h3 className="mt-5 mb-2 text-xs font-semibold tracking-wide text-stone-500 uppercase">Segments</h3>
              <div className="grid gap-2 sm:grid-cols-2">
                {!segs.data && <Skeleton className="h-16" />}
                {segs.data?.segments
                  .filter((s) => s.guests > 0)
                  .map((s) => (
                    <button key={s.key} onClick={() => setAud({ kind: "segment", key: s.key })} className={cx("flex items-start gap-3 rounded-lg p-3 text-left ring-1 ring-inset", aud.kind === "segment" && aud.key === s.key ? "bg-brand-50 ring-2 ring-brand-600" : "ring-stone-200 hover:ring-stone-300")}>
                      <span className="mt-1 size-2.5 shrink-0 rounded-full" style={{ background: SEGMENT_COLORS[s.key] }} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between text-sm font-medium">
                          {s.label} <span className="text-xs font-normal text-stone-500">{s.reachable} reachable</span>
                        </span>
                        <span className="block truncate text-xs text-stone-500">{s.description}</span>
                      </span>
                    </button>
                  ))}
              </div>
              <div className="mt-5 flex justify-end">
                <Button onClick={() => setStep(2)} icon={<ArrowRight className="size-4" />}>
                  Next: message
                </Button>
              </div>
            </Card>
          )}

          {step === 2 && (
            <Card title="What should it say?" description="Messages use your WhatsApp-approved templates. The guest's first name and your restaurant name fill in automatically.">
              <div className="flex flex-col gap-2">
                {approved.map((t) => (
                  <label key={t.id} className={cx("flex cursor-pointer gap-3 rounded-lg p-3 ring-1 ring-inset", templateId === t.id ? "bg-brand-50 ring-2 ring-brand-600" : "ring-stone-200 hover:ring-stone-300")}>
                    <input type="radio" name="tpl" className="mt-1 accent-brand-600" checked={templateId === t.id} onChange={() => setTemplateId(t.id)} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        {t.name} <Badge tone={t.category === "marketing" ? "warn" : "info"}>{t.category}</Badge> <Badge>{t.language === "hi" ? "हिन्दी" : "English"}</Badge>
                      </span>
                      <span className="mt-1 block text-sm text-stone-600">{t.body}</span>
                    </span>
                  </label>
                ))}
              </div>
              <div className="mt-4 rounded-lg bg-stone-50 p-4">
                <Checkbox
                  checked={holdout}
                  onChange={setHoldout}
                  label={
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <FlaskConical className="size-4 text-brand-600" /> Keep a test group (recommended)
                    </span>
                  }
                  description="We hold back a random 10% and don't message them, so the report can show how many visits your message actually caused."
                />
              </div>
              <div className="mt-5 flex justify-between">
                <Button variant="secondary" onClick={() => setStep(1)}>
                  Back
                </Button>
                <Button onClick={() => setStep(3)} disabled={!templateId} icon={<ArrowRight className="size-4" />}>
                  Next: review
                </Button>
              </div>
            </Card>
          )}

          {step === 3 && (
            <Card title="Review and send">
              <dl className="divide-y divide-stone-100 text-sm">
                {[
                  ["Audience", audLabel],
                  ["Template", template?.name],
                  ["Test group", holdout ? `${(est?.holdoutBps ?? 1000) / 100}% held back for measurement` : "Off"],
                  ["Timing", "Now, respecting quiet hours (no messages 9 pm – 9 am IST)"],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-4 py-2.5">
                    <dt className="text-stone-500">{k}</dt>
                    <dd className="text-right font-medium">{v}</dd>
                  </div>
                ))}
              </dl>
              <Field label="Campaign name" className="mt-4" htmlFor="cn">
                <Input id="cn" value={name} onChange={(e) => setName(e.target.value)} placeholder={audLabel} />
              </Field>
              <div className="mt-4 rounded-lg bg-stone-50 p-4">
                <Checkbox checked={confirm} onChange={setConfirm} label={`I approve sending ${est?.counts.sendable ?? 0} messages for about ${est ? rupees(est.cost.totalPaise) : "…"} incl. GST`} />
              </div>
              {error && (
                <div className="mt-4">
                  <Notice tone="bad">{error}</Notice>
                </div>
              )}
              <div className="mt-5 flex flex-wrap justify-between gap-2">
                <Button variant="secondary" onClick={() => setStep(2)}>
                  Back
                </Button>
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={() => submit(false)} loading={busy}>
                    Save draft
                  </Button>
                  <Button onClick={() => submit(true)} loading={busy} disabled={!confirm || !est || est.counts.sendable === 0}>
                    Approve and send
                  </Button>
                </div>
              </div>
            </Card>
          )}
        </div>

        <aside className="flex flex-col gap-4 lg:sticky lg:top-24 lg:self-start">
          {template && <PhonePreview sender={session.org.name.replace(" (DEMO)", "")} body={preview} />}
          <Card title="Cost and reach" action={<CircleDollarSign className="size-4 text-stone-400" />}>
            {error && <Notice tone="bad">{error}</Notice>}
            {!est && !error && <Skeleton className="h-40" />}
            {est && (
              <div className="flex flex-col gap-3 text-sm" aria-live="polite">
                <div>
                  <div className="text-3xl font-semibold tabular-nums">{rupees(est.cost.totalPaise)}</div>
                  <p className="text-xs text-stone-500">
                    {est.cost.messages} × {microRupees(est.cost.rateMicro)} {est.category} + GST {rupees(est.cost.taxPaise)}. Meta&apos;s rate, no markup.
                  </p>
                </div>
                <ul className="divide-y divide-stone-100">
                  {[
                    ["Matching guests", est.counts.audience, false],
                    ["Will get the message", est.counts.sendable, true],
                    ["Test group (not messaged)", est.counts.control, false],
                    ["Haven't agreed to offers", est.counts.noConsent, false],
                    ["Said STOP", est.counts.optedOut, false],
                    ["Messaged recently, skipped", est.counts.frequencyCap, false],
                  ].map(([k, v, strong]) => (
                    <li key={String(k)} className="flex justify-between py-1.5">
                      <span className="text-stone-600">{k}</span>
                      <span className={cx("tabular-nums", strong && "font-semibold")}>{String(v)}</span>
                    </li>
                  ))}
                </ul>
                {est.holdoutWarning && <Notice tone="warn">{est.holdoutWarning}</Notice>}
                <div className="rounded-lg bg-stone-50 p-3 text-xs">
                  Budget left this month: <strong>{microRupees(est.budget.remainingMicro)}</strong>
                  {est.budget.willStopEarly && <p className="mt-1 text-amber-800">Covers about {est.budget.affordableMessages} messages. Sending stops there; nothing goes over your cap.</p>}
                </div>
                <p className="flex items-start gap-1.5 text-xs text-stone-500">
                  <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-brand-600" /> Nothing is sent until you approve. STOP replies are honoured instantly.
                </p>
              </div>
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}

export default function NewCampaign() {
  return (
    <Suspense>
      <NewCampaignInner />
    </Suspense>
  );
}
