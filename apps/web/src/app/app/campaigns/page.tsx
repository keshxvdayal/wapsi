"use client";
import { Badge, Button, Card, EmptyState, PageHeader, Skeleton, type Tone } from "@wapsi/ui";
import { ArrowRight, Plus, Send } from "lucide-react";
import Link from "next/link";
import { istDate, microRupees, useApi } from "@/lib/client";

interface C {
  id: string;
  name: string;
  status: string;
  spent_micro: number;
  holdout_bps: number;
  created_at: string;
  started_at: string | null;
  estimate: { counts: { sendable: number; audience: number }; cost: { totalPaise: number } } | null;
}

const STATUS: Record<string, { label: string; tone: Tone }> = {
  draft: { label: "Draft", tone: "neutral" },
  queued: { label: "Queued", tone: "info" },
  sending: { label: "Sending", tone: "info" },
  sent: { label: "Sent", tone: "good" },
  stopped_budget: { label: "Stopped at budget", tone: "warn" },
  cancelled: { label: "Cancelled", tone: "bad" },
};

const IDEAS = [
  { title: "Bring back guests away 30+ days", body: "Usually the best first message.", href: "/app/campaigns/new?preset=lapsed30" },
  { title: "Thank your champions", body: "Your most frequent guests: a small surprise goes a long way.", href: "/app/campaigns/new?segment=champions" },
  { title: "Save at-risk regulars", body: "Guests who used to come often but haven't lately.", href: "/app/campaigns/new?segment=at_risk" },
];

export default function Campaigns() {
  const list = useApi<{ campaigns: C[] }>("/campaigns");
  return (
    <div>
      <PageHeader
        title="Campaigns"
        description="One-off WhatsApp messages to a group of guests. You see the cost before sending, and every campaign keeps a test group so you can see what it really earned."
        actions={
          <Link href="/app/campaigns/new">
            <Button icon={<Plus className="size-4" />}>New campaign</Button>
          </Link>
        }
      />
      {list.error?.status === 402 && <EmptyState icon={<Send className="size-6" />} title="Campaigns are on the Core plan" body="Your guests and data stay exactly as they are on Free." action={<Link href="/app/settings?tab=billing"><Button>See plans</Button></Link>} />}

      <div className="mb-6 grid gap-3 md:grid-cols-3">
        {IDEAS.map((i) => (
          <Link key={i.title} href={i.href} className="group rounded-xl bg-linear-to-br from-brand-50 to-white p-4 ring-1 ring-brand-100 hover:ring-brand-300">
            <div className="text-sm font-semibold text-stone-900">{i.title}</div>
            <p className="mt-1 text-xs text-stone-600">{i.body}</p>
            <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-brand-700">
              Start <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" />
            </span>
          </Link>
        ))}
      </div>

      {list.data?.campaigns.length === 0 && <EmptyState icon={<Send className="size-6" />} title="No campaigns yet" body="Pick an idea above to get started." />}
      <div className="flex flex-col gap-3">
        {!list.data && !list.error && Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)}
        {list.data?.campaigns.map((c) => (
          <Link key={c.id} href={`/app/campaigns/${c.id}`}>
            <Card className="transition-shadow hover:shadow-md">
              <div className="flex flex-wrap items-center gap-4">
                <span className="flex size-10 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
                  <Send className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-stone-900">{c.name}</div>
                  <div className="text-xs text-stone-500">
                    {c.started_at ? `Sent ${istDate(c.started_at)}` : `Created ${istDate(c.created_at)}`} · test group {c.holdout_bps / 100}%
                  </div>
                </div>
                <div className="hidden text-right sm:block">
                  <div className="text-xs text-stone-500">Recipients</div>
                  <div className="font-medium tabular-nums">{c.estimate?.counts.sendable ?? "—"}</div>
                </div>
                <div className="hidden text-right sm:block">
                  <div className="text-xs text-stone-500">{c.status === "draft" ? "Est. cost" : "Spent"}</div>
                  <div className="font-medium tabular-nums">{c.status === "draft" ? microRupees((c.estimate?.cost.totalPaise ?? 0) * 10000) : microRupees(c.spent_micro)}</div>
                </div>
                <Badge tone={STATUS[c.status]?.tone ?? "neutral"} dot>
                  {STATUS[c.status]?.label ?? c.status}
                </Badge>
              </div>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
