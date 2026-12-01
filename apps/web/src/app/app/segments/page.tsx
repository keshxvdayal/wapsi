"use client";
import { Button, Card, PageHeader, Skeleton } from "@wapsi/ui";
import { ArrowRight, Send, Users } from "lucide-react";
import Link from "next/link";
import { Donut } from "@/components/charts";
import { compactRupees, SEGMENT_COLORS, useApi } from "@/lib/client";

interface Seg {
  key: string;
  label: string;
  description: string;
  action: string;
  guests: number;
  revenuePaise: number;
  avgVisits: number;
  reachable: number;
}

export default function Segments() {
  const s = useApi<{ segments: Seg[] }>("/segments");
  const segs = s.data?.segments ?? [];
  const total = segs.reduce((a, b) => a + b.guests, 0);
  const rev = segs.reduce((a, b) => a + b.revenuePaise, 0);
  const top = segs.filter((x) => ["champions", "loyal"].includes(x.key));
  const topShare = rev ? Math.round((top.reduce((a, b) => a + b.revenuePaise, 0) / rev) * 100) : 0;
  const topGuests = total ? Math.round((top.reduce((a, b) => a + b.guests, 0) / total) * 100) : 0;

  return (
    <div>
      <PageHeader title="Segments" description="Every member is placed automatically by how recently and how often they visit. Groups update every time a bill comes in." />
      <div className="mb-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          {s.data ? (
            <div className="flex items-center gap-5">
              <Donut
                size={150}
                data={segs.filter((x) => x.guests > 0).map((x) => ({ label: x.label, value: x.guests, color: SEGMENT_COLORS[x.key]! }))}
                center={
                  <>
                    <div className="text-2xl font-semibold tabular-nums">{total.toLocaleString("en-IN")}</div>
                    <div className="text-xs text-stone-500">members</div>
                  </>
                }
              />
              <div className="text-sm">
                <p className="text-stone-600">Champions and loyal guests are</p>
                <p className="text-2xl font-semibold text-brand-700">{topGuests}% of members</p>
                <p className="text-stone-600">
                  but bring <strong className="text-stone-900">{topShare}%</strong> of member revenue.
                </p>
              </div>
            </div>
          ) : (
            <Skeleton className="h-36" />
          )}
        </Card>
        <Card className="lg:col-span-2" title="How segments work">
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="font-medium">Recency</dt>
              <dd className="text-stone-600">Days since their last paid visit.</dd>
            </div>
            <div>
              <dt className="font-medium">Frequency</dt>
              <dd className="text-stone-600">Paid visits in the last 12 months.</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="font-medium">Reachable</dt>
              <dd className="text-stone-600">Guests in the group who agreed to WhatsApp offers. Only they can be messaged.</dd>
            </div>
          </dl>
        </Card>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {!s.data && Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-56 rounded-xl" />)}
        {segs.map((x) => (
          <Card key={x.key} className="flex flex-col">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="size-3 rounded-full" style={{ background: SEGMENT_COLORS[x.key] }} />
                <h2 className="font-semibold">{x.label}</h2>
              </div>
              <span className="text-2xl font-semibold tabular-nums">{x.guests}</span>
            </div>
            <p className="mt-1 text-sm text-stone-500">{x.description}</p>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-stone-100">
              <div className="h-full rounded-full" style={{ width: `${total ? (x.guests / total) * 100 : 0}%`, background: SEGMENT_COLORS[x.key] }} />
            </div>
            <dl className="mt-4 grid grid-cols-3 gap-2 text-sm">
              <div>
                <dt className="text-xs text-stone-500">Spend / yr</dt>
                <dd className="font-medium tabular-nums">{compactRupees(x.revenuePaise)}</dd>
              </div>
              <div>
                <dt className="text-xs text-stone-500">Avg visits</dt>
                <dd className="font-medium tabular-nums">{x.avgVisits}</dd>
              </div>
              <div>
                <dt className="text-xs text-stone-500">Reachable</dt>
                <dd className="font-medium tabular-nums">{x.reachable}</dd>
              </div>
            </dl>
            <p className="mt-4 flex-1 rounded-lg bg-stone-50 px-3 py-2 text-sm text-stone-700">{x.action}</p>
            <div className="mt-4 flex gap-2">
              <Link href={`/app/guests?segment=${x.key}`} className="flex-1">
                <Button variant="secondary" size="sm" className="w-full" icon={<Users className="size-3.5" />}>
                  View guests
                </Button>
              </Link>
              <Link href={`/app/campaigns/new?segment=${x.key}`} className="flex-1">
                <Button size="sm" className="w-full" disabled={x.reachable === 0} icon={<Send className="size-3.5" />}>
                  Message
                </Button>
              </Link>
            </div>
          </Card>
        ))}
      </div>
      <p className="mt-6 flex items-center gap-1 text-sm text-stone-500">
        Want a group that isn&apos;t here? Campaigns also target by last visit, number of visits and outlet. <Link className="inline-flex items-center gap-0.5 text-brand-700 hover:underline" href="/app/campaigns/new">New campaign <ArrowRight className="size-3.5" /></Link>
      </p>
    </div>
  );
}
