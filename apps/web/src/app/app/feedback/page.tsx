"use client";
import { Avatar, Badge, Button, Card, EmptyState, Field, Kpi, Modal, PageHeader, Select, Skeleton, Stars, Tabs, Textarea, useToast } from "@wapsi/ui";
import { CheckCircle2, MessageSquareHeart, QrCode, Smile, Star, ThumbsDown } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { BarList, PALETTE, TimeChart } from "@/components/charts";
import { api, errorMessage, shortDate, timeAgo, useApi } from "@/lib/client";
import { useSession } from "@/lib/session";

interface Summary {
  count: number;
  average: number | null;
  openNegative: number;
  netScore: number | null;
  distribution: { rating: number; n: number }[];
  tags: { tag: string; n: number; avg: number }[];
  weekly: { week: string; avg: number; n: number }[];
}
interface Item {
  id: string;
  rating: number;
  comment: string | null;
  tags: string[];
  channel: string;
  status: "open" | "resolved";
  resolution_note: string | null;
  created_at: string;
  outlet_name: string;
  guest_id: string | null;
  guest_name: string | null;
  phone_last4: string | null;
  visit_count: number | null;
}

export default function Feedback() {
  const session = useSession();
  const toast = useToast();
  const [tab, setTab] = useState<"attention" | "all" | "resolved">("attention");
  const [outlet, setOutlet] = useState("");
  const [days, setDays] = useState(30);
  const sum = useApi<Summary>(`/feedback/summary?days=${days}`, [days]);
  const q = tab === "attention" ? "status=open&maxRating=3" : tab === "resolved" ? "status=resolved" : "";
  const list = useApi<{ items: Item[] }>(`/feedback?limit=100&${q}${outlet ? `&outletId=${outlet}` : ""}`, [tab, outlet]);
  const [resolving, setResolving] = useState<Item | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function resolve() {
    if (!resolving) return;
    setBusy(true);
    try {
      await api.post(`/feedback/${resolving.id}/resolve`, { note });
      toast("good", "Marked as resolved");
      setResolving(null);
      setNote("");
      await Promise.all([list.reload(), sum.reload()]);
    } catch (e) {
      toast("bad", errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const s = sum.data;
  return (
    <div>
      <PageHeader
        title="Feedback"
        description="Guests rate their visit from the table QR. Low ratings land here so you can make it right, fast."
        actions={
          <>
            <Select aria-label="Period" value={String(days)} onChange={(e) => setDays(Number(e.target.value))} className="w-36">
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
              <option value="365">Last 12 months</option>
            </Select>
            <Link href="/app/settings?tab=outlets">
              <Button variant="secondary" icon={<QrCode className="size-4" />}>
                Feedback QR
              </Button>
            </Link>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {s ? (
          <>
            <Kpi icon={<Star className="size-3.5" />} label="Average rating" value={<span className="flex items-center gap-2">{s.average?.toFixed(1) ?? "—"} {s.average ? <Stars value={s.average} /> : null}</span>} />
            <Kpi icon={<Smile className="size-3.5" />} label="Satisfaction score" value={s.netScore === null ? "—" : `${s.netScore > 0 ? "+" : ""}${s.netScore}`} explain="% of 5-star ratings minus % of 1–3 star ratings. Above +30 is good." />
            <Kpi icon={<MessageSquareHeart className="size-3.5" />} label="Responses" value={s.count} />
            <Kpi icon={<ThumbsDown className="size-3.5" />} label="Unhappy, not yet handled" value={<span className={s.openNegative ? "text-red-700" : ""}>{s.openNegative}</span>} />
          </>
        ) : (
          Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24 rounded-xl" />)
        )}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card title="Rating trend" description="Weekly average, last 12 weeks" className="lg:col-span-2">
          {s && s.weekly.length > 1 ? (
            <TimeChart
              height={200}
              ariaLabel="Weekly average rating"
              labels={s.weekly.map((w) => w.week)}
              formatX={shortDate}
              formatY={(v) => v.toFixed(1)}
              series={[{ key: "avg", label: "Avg rating", color: PALETTE.saffron, values: s.weekly.map((w) => w.avg), type: "line" }]}
            />
          ) : (
            <p className="py-12 text-center text-sm text-stone-500">The trend appears after two weeks of feedback.</p>
          )}
        </Card>
        <Card title="Ratings">
          {s && (
            <ul className="flex flex-col gap-2">
              {[...s.distribution].reverse().map((d) => (
                <li key={d.rating} className="flex items-center gap-3 text-sm">
                  <span className="flex w-8 items-center gap-0.5 tabular-nums">
                    {d.rating} <Star className="size-3 fill-amber-400 text-amber-400" />
                  </span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-stone-100">
                    <div className="h-full rounded-full" style={{ width: `${s.count ? (d.n / s.count) * 100 : 0}%`, background: d.rating >= 4 ? PALETTE.brand : d.rating === 3 ? PALETTE.saffron : PALETTE.rose }} />
                  </div>
                  <span className="w-8 text-right text-stone-500 tabular-nums">{d.n}</span>
                </li>
              ))}
            </ul>
          )}
          {s && s.tags.length > 0 && (
            <>
              <h3 className="mt-5 mb-2 text-sm font-medium">What guests mention</h3>
              <BarList items={s.tags.map((t) => ({ label: t.tag, value: t.n, sub: `avg ${t.avg.toFixed(1)}★` }))} color={PALETTE.sky} />
            </>
          )}
        </Card>
      </div>

      <div className="mt-6">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: "attention", label: "Needs a reply", count: s?.openNegative },
              { value: "all", label: "All feedback" },
              { value: "resolved", label: "Resolved" },
            ]}
          />
          {session.outlets.length > 1 && (
            <Select aria-label="Outlet" value={outlet} onChange={(e) => setOutlet(e.target.value)} className="w-44">
              <option value="">All outlets</option>
              {session.outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          )}
        </div>
        {list.data?.items.length === 0 ? (
          <EmptyState icon={<CheckCircle2 className="size-6" />} title={tab === "attention" ? "Nobody is waiting for a reply" : "No feedback yet"} body={tab === "attention" ? "Unhappy guests (3 stars or fewer) show up here until someone handles them." : "Put the feedback QR on tables and bills."} />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {!list.data && Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-32 rounded-xl" />)}
            {list.data?.items.map((f) => (
              <Card key={f.id}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <Avatar name={f.guest_name ?? "Anonymous"} />
                    <div>
                      {f.guest_id ? (
                        <Link href={`/app/guests/${f.guest_id}`} className="font-medium hover:text-brand-700">
                          {f.guest_name ?? "Member"}
                        </Link>
                      ) : (
                        <span className="font-medium text-stone-700">Anonymous guest</span>
                      )}
                      <div className="text-xs text-stone-500">
                        {f.outlet_name} · {timeAgo(f.created_at)}
                        {f.visit_count ? ` · ${f.visit_count} visits` : ""}
                      </div>
                    </div>
                  </div>
                  <Stars value={f.rating} />
                </div>
                <p className="mt-3 text-sm text-stone-800">{f.comment ? `“${f.comment}”` : <span className="text-stone-400">No comment</span>}</p>
                {f.tags.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {f.tags.map((t) => (
                      <Badge key={t}>{t}</Badge>
                    ))}
                  </div>
                )}
                <div className="mt-4 flex items-center justify-between gap-2 border-t border-stone-100 pt-3">
                  {f.status === "resolved" ? (
                    <p className="text-xs text-stone-500">
                      <CheckCircle2 className="mr-1 inline size-3.5 text-emerald-600" />
                      {f.resolution_note}
                    </p>
                  ) : f.rating <= 3 ? (
                    <>
                      <Badge tone="bad" dot>
                        Needs a reply
                      </Badge>
                      <Button size="sm" onClick={() => setResolving(f)}>
                        Mark handled
                      </Button>
                    </>
                  ) : (
                    <Badge tone="good" dot>
                      Happy guest
                    </Badge>
                  )}
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      <Modal
        open={Boolean(resolving)}
        onClose={() => setResolving(null)}
        title="How did you make it right?"
        description="A short note helps your team learn. It isn't sent to the guest."
        footer={
          <>
            <Button variant="secondary" onClick={() => setResolving(null)}>
              Cancel
            </Button>
            <Button onClick={resolve} loading={busy} disabled={note.trim().length < 2}>
              Mark handled
            </Button>
          </>
        }
      >
        <Field label="What happened" htmlFor="res-note">
          <Textarea id="res-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Called the guest, apologised, added 100 points." />
        </Field>
      </Modal>
    </div>
  );
}
