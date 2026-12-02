"use client";
import { Badge, Button, Card, cx, EmptyState, PageHeader, Skeleton, useToast } from "@wapsi/ui";
import { ArrowRight, Cake, CheckCircle2, Gift, Info, MessageSquareHeart, Receipt, Send, Sparkles, Wallet, Wand2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, errorMessage, rupees, useApi } from "@/lib/client";
import { can, useSession } from "@/lib/session";

interface Suggestion {
  id: string;
  kind: "campaign" | "journey" | "referrals" | "feedback" | "bills" | "budget" | "program";
  priority: number;
  title: string;
  body: string;
  costPaise: number | null;
  expectedRevenuePaise: number | null;
  basis: string;
  action: { type: string; href?: string };
  actionLabel: string;
}

const ICON: Record<Suggestion["kind"], React.ReactNode> = {
  campaign: <Send className="size-5" />,
  journey: <Cake className="size-5" />,
  referrals: <Gift className="size-5" />,
  feedback: <MessageSquareHeart className="size-5" />,
  bills: <Receipt className="size-5" />,
  budget: <Wallet className="size-5" />,
  program: <Sparkles className="size-5" />,
};
const TONE: Record<Suggestion["kind"], string> = {
  campaign: "from-brand-500 to-brand-700",
  journey: "from-pink-500 to-rose-600",
  referrals: "from-amber-400 to-orange-500",
  feedback: "from-sky-500 to-indigo-600",
  bills: "from-stone-500 to-stone-700",
  budget: "from-violet-500 to-purple-700",
  program: "from-teal-500 to-emerald-700",
};

export default function Assistant() {
  const session = useSession();
  const toast = useToast();
  const router = useRouter();
  const s = useApi<{ suggestions: Suggestion[] }>("/assistant");
  const [summary, setSummary] = useState<{ text: string | null; reason: string | null } | null>(null);
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});

  async function approve(x: Suggestion) {
    if (x.action.type === "link") return router.push(x.action.href!);
    setBusy(x.id);
    try {
      const r = await api.post<{ result: string; href: string }>("/assistant/approve", { id: x.id });
      setDone((d) => ({ ...d, [x.id]: r.href }));
      toast("good", r.result === "campaign_draft" ? "Draft campaign created. Review the cost and approve it to send." : "Done");
    } catch (e) {
      toast("bad", errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function writeSummary() {
    setWriting(true);
    try {
      setSummary(await api.get("/assistant/summary"));
    } catch (e) {
      setSummary({ text: null, reason: errorMessage(e) });
    } finally {
      setWriting(false);
    }
  }

  const list = s.data?.suggestions ?? [];
  return (
    <div>
      <PageHeader
        eyebrow="Assistant"
        title="What to do next"
        description="Suggestions worked out from your own numbers, each with what it costs and what it could bring back. Nothing is sent or changed until you approve it."
      />

      <section className="animate-rise relative mb-6 overflow-hidden rounded-3xl bg-linear-to-br from-cocoa-900 via-cocoa-950 to-stone-950 p-6 text-white shadow-lift sm:p-8">
        <div aria-hidden className="bg-grid absolute inset-0 [mask-image:radial-gradient(ellipse_at_left,black,transparent_70%)]" />
        <div aria-hidden className="absolute -top-20 right-10 size-64 rounded-full bg-brand-400/25 blur-3xl" />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 text-sm font-semibold text-brand-200">
              <Wand2 className="size-4" /> Your week in a paragraph
            </div>
            {summary?.text ? (
              <p className="mt-3 text-lg leading-relaxed text-white/90">{summary.text}</p>
            ) : summary?.reason ? (
              <p className="mt-3 text-white/70">{summary.reason}</p>
            ) : (
              <p className="mt-3 text-white/70">Get a short, plain-English note on how the last 7 days went and the one thing worth doing next. Written by AI from your totals only; no guest details are shared.</p>
            )}
          </div>
          <Button variant="secondary" onClick={writeSummary} loading={writing} className="shrink-0 ring-0" icon={<Sparkles className="size-4 text-brand-600" />}>
            {summary?.text ? "Rewrite" : "Write my summary"}
          </Button>
        </div>
      </section>

      {!s.data && (
        <div className="grid gap-4 md:grid-cols-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-56 rounded-2xl" />
          ))}
        </div>
      )}
      {s.data && list.length === 0 && <EmptyState icon={<CheckCircle2 className="size-6" />} title="Nothing needs you right now" body="As bills, feedback and campaign results come in, suggestions show up here." />}
      <div className="grid gap-4 md:grid-cols-2">
        {list.map((x, i) => (
          <Card key={x.id} className={cx("flex flex-col", i === 0 && "md:col-span-2")}>
            <div className="flex items-start gap-4">
              <span className={cx("flex size-11 shrink-0 items-center justify-center rounded-xl bg-linear-to-br text-white shadow-lg", TONE[x.kind])}>{ICON[x.kind]}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  {i === 0 && <Badge tone="brand">Top pick</Badge>}
                  <h2 className="text-lg font-semibold tracking-tight">{x.title}</h2>
                </div>
                <p className="mt-1 text-sm text-stone-600">{x.body}</p>
              </div>
            </div>
            {(x.costPaise !== null || x.expectedRevenuePaise !== null) && (
              <div className="mt-5 grid grid-cols-2 gap-3 sm:max-w-md">
                <div className="rounded-xl bg-stone-50 p-3 ring-1 ring-stone-900/5">
                  <div className="text-xs text-stone-500">Costs about</div>
                  <div className="text-xl font-semibold tabular-nums">{x.costPaise === null ? "Free" : rupees(x.costPaise)}</div>
                </div>
                <div className="rounded-xl bg-emerald-50 p-3 ring-1 ring-emerald-200/60">
                  <div className="text-xs text-emerald-800">Could bring back</div>
                  <div className="text-xl font-semibold text-emerald-900 tabular-nums">{x.expectedRevenuePaise === null ? "—" : rupees(x.expectedRevenuePaise)}</div>
                </div>
              </div>
            )}
            <p className="mt-4 flex gap-1.5 text-xs text-stone-500">
              <Info className="mt-0.5 size-3.5 shrink-0" /> {x.basis}
            </p>
            <div className="mt-5 flex flex-1 items-end">
              {done[x.id] ? (
                <Link href={done[x.id]!} className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 hover:underline">
                  <CheckCircle2 className="size-4" /> Done. Open it <ArrowRight className="size-4" />
                </Link>
              ) : (
                <Button onClick={() => approve(x)} loading={busy === x.id} disabled={x.action.type !== "link" && !can(session.role, "manage")} variant={x.action.type === "link" ? "secondary" : "primary"} icon={x.action.type === "link" ? <ArrowRight className="size-4" /> : <CheckCircle2 className="size-4" />}>
                  {x.actionLabel}
                </Button>
              )}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
