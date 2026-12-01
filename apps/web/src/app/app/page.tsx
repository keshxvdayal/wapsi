"use client";
import { Badge, Button, Card, cx, Delta, Kpi, Notice, Segmented, Select, Skeleton, Stars } from "@wapsi/ui";
import { ArrowRight, CheckCircle2, Circle, Coins, IndianRupee, MessageSquareHeart, QrCode, Receipt, Send, Star, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { Legend, PALETTE, Sparkline, TimeChart } from "@/components/charts";
import { compactRupees, rupees, SEGMENT_COLORS, shortDate, timeAgo, useApi } from "@/lib/client";
import { useSession } from "@/lib/session";

interface KpiT { key: string; label: string; value: number; previous: number; change: number | null; unit: "paise" | "count" | "%" | "rating"; explain: string }
interface Overview { days: number; kpis: KpiT[]; series: { day: string; revenue: number; bills: number; member_bills: number; returning: number }[] }
interface Segment { key: string; label: string; description: string; action: string; guests: number; revenuePaise: number; reachable: number; tone: string }
interface Activity { kind: "bill" | "redeem" | "feedback" | "join"; at: string; title: string; detail: string | null; ref: string | null; amount: number | null }

const KPI_ICON: Record<string, React.ReactNode> = {
  revenue: <IndianRupee className="size-3.5" />,
  bills: <Receipt className="size-3.5" />,
  new_guests: <UserPlus className="size-3.5" />,
  returning_share: <Users className="size-3.5" />,
  avg_bill: <Coins className="size-3.5" />,
  member_share: <Users className="size-3.5" />,
  rewards_used: <Coins className="size-3.5" />,
  rating: <Star className="size-3.5" />,
};

function fmtKpi(k: KpiT) {
  if (k.unit === "paise") return k.key === "revenue" ? compactRupees(k.value) : rupees(k.value);
  if (k.unit === "%") return `${k.value}%`;
  if (k.unit === "rating") return k.value ? k.value.toFixed(1) : "—";
  return k.value.toLocaleString("en-IN");
}

function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

function Welcome() {
  const q = useSearchParams();
  if (!q.get("welcome")) return null;
  return (
    <div className="mb-6">
      <Notice tone="good" title={`Your rewards program is live. Set up in ${q.get("minutes")} minutes.`}>
        Open the counter screen to enrol your first guest, or print your table QR code from Settings.
      </Notice>
    </div>
  );
}

function SetupChecklist() {
  const programs = useApi<{ programs: { status: string }[] }>("/programs");
  const wa = useApi<{ accounts: { status: string }[] }>("/whatsapp");
  const guests = useApi<{ items: unknown[] }>("/guests?limit=1");
  const team = useApi<{ members: unknown[] }>("/team");
  const steps = [
    { done: Boolean(programs.data?.programs.some((p) => p.status === "live")), label: "Publish a rewards program", href: "/app/program" },
    { done: Boolean(guests.data?.items.length), label: "Enrol your first guest at the counter", href: "/counter" },
    { done: Boolean(wa.data?.accounts.some((a) => a.status === "connected")), label: "Connect WhatsApp", href: "/app/settings?tab=whatsapp" },
    { done: (team.data?.members.length ?? 0) > 1, label: "Invite your counter staff", href: "/app/settings?tab=team" },
  ];
  if (!programs.data || !wa.data || !guests.data) return null;
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  return (
    <Card title="Finish setting up" description={`${done} of ${steps.length} done. Each step takes about a minute.`} className="mb-6">
      <ul className="grid gap-2 sm:grid-cols-2">
        {steps.map((s) => (
          <li key={s.label}>
            <Link href={s.href} className={cx("flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm ring-1 ring-inset", s.done ? "bg-stone-50 text-stone-500 ring-stone-200 line-through" : "bg-white ring-stone-200 hover:ring-brand-400")}>
              {s.done ? <CheckCircle2 className="size-5 text-brand-600" /> : <Circle className="size-5 text-stone-300" />}
              {s.label}
              {!s.done && <ArrowRight className="ml-auto size-4 text-stone-400" />}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const ACT: Record<Activity["kind"], { icon: React.ReactNode; verb: string; tone: string }> = {
  bill: { icon: <Receipt className="size-3.5" />, verb: "visited", tone: "bg-stone-100 text-stone-600" },
  redeem: { icon: <Coins className="size-3.5" />, verb: "used a reward", tone: "bg-amber-100 text-amber-700" },
  feedback: { icon: <MessageSquareHeart className="size-3.5" />, verb: "left feedback", tone: "bg-sky-100 text-sky-700" },
  join: { icon: <UserPlus className="size-3.5" />, verb: "joined", tone: "bg-brand-100 text-brand-700" },
};

export default function Overview() {
  const session = useSession();
  const [days, setDays] = useState(30);
  const [outlet, setOutlet] = useState("");
  const [metric, setMetric] = useState<"revenue" | "visits">("revenue");
  const ov = useApi<Overview>(`/analytics/overview?days=${days}${outlet ? `&outletId=${outlet}` : ""}`, [days, outlet]);
  const seg = useApi<{ segments: Segment[] }>("/segments");
  const act = useApi<{ items: Activity[] }>("/analytics/activity");
  const liab = useApi<{ programs: { name: string; outstandingValuePaise: number; expiringSoonValuePaise: number; redemptionRateBps: number; rewardCostBps: number; warning: boolean; explanation: string }[] }>("/liability");
  const camps = useApi<{ campaigns: { id: string; name: string; status: string }[] }>("/campaigns");
  const lastSent = camps.data?.campaigns.find((c) => ["sent", "stopped_budget"].includes(c.status));
  const report = useApi<{ lift: { incrementalRevenuePaise: number | null; attributedRevenuePaise: number; incrementalRoi: number | null; confidence: string; treatedRateBps: number; controlRateBps: number | null }; costPaise: number }>(lastSent ? `/campaigns/${lastSent.id}/report` : null, [lastSent?.id]);

  const kpi = (key: string) => ov.data?.kpis.find((k) => k.key === key);
  const spark = useMemo(() => {
    const s = ov.data?.series ?? [];
    const wk = (f: (x: Overview["series"][number]) => number) => s.map(f);
    return { revenue: wk((x) => x.revenue), bills: wk((x) => x.bills), returning_share: wk((x) => (x.member_bills ? (x.returning / x.member_bills) * 100 : 0)), new_guests: wk((x) => x.member_bills - x.returning) };
  }, [ov.data]);

  const segments = seg.data?.segments ?? [];
  const totalGuests = segments.reduce((a, b) => a + b.guests, 0);
  const focus = segments.filter((s) => ["at_risk", "cant_lose", "needs_attention"].includes(s.key) && s.guests > 0);

  return (
    <div>
      <Suspense>
        <Welcome />
      </Suspense>
      <section className="animate-rise relative mb-6 overflow-hidden rounded-3xl bg-brand-950 p-6 text-white shadow-lift sm:p-8">
        <div aria-hidden className="bg-grid absolute inset-0 [mask-image:radial-gradient(ellipse_at_top_right,black,transparent_70%)]" />
        <div aria-hidden className="absolute -top-24 -right-16 size-80 rounded-full bg-brand-400/30 blur-3xl" />
        <div aria-hidden className="absolute -bottom-28 left-1/3 size-72 rounded-full bg-saffron-500/15 blur-3xl" />
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-sm text-white/60">{new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" })}</p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">{greeting()}</h1>
            <p className="mt-2 max-w-md text-sm text-white/70">Here&apos;s how {session.org.name.replace(" (DEMO)", "")} is doing. Every number compares with the previous {days} days.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 [&_select]:bg-white/10 [&_select]:text-white [&_select]:ring-white/15 [&_[role=radiogroup]]:bg-white/10 [&_[role=radio]]:text-white/70 [&_[aria-checked=true]]:!bg-white [&_[aria-checked=true]]:!text-stone-900">
            {session.outlets.length > 1 && (
              <Select aria-label="Outlet" value={outlet} onChange={(e) => setOutlet(e.target.value)} className="w-44">
                <option value="" className="text-stone-900">All outlets</option>
                {session.outlets.map((o) => (
                  <option key={o.id} value={o.id} className="text-stone-900">
                    {o.name}
                  </option>
                ))}
              </Select>
            )}
            <Segmented label="Period" value={days} onChange={setDays} options={[{ value: 7, label: "7d" }, { value: 30, label: "30d" }, { value: 90, label: "90d" }]} />
          </div>
        </div>
        <div className="relative mt-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
          {(["revenue", "bills", "new_guests", "returning_share"] as const).map((key) => {
            const k = kpi(key);
            return (
              <div key={key} className="rounded-2xl bg-white/[0.07] p-4 ring-1 ring-white/10 backdrop-blur">
                <div className="flex items-center gap-2 text-xs font-medium text-white/60">
                  <span className="flex size-6 items-center justify-center rounded-md bg-white/10 text-brand-200 [&_svg]:size-3.5">{KPI_ICON[key]}</span>
                  {k?.label ?? "…"}
                </div>
                {k ? (
                  <>
                    <div className="mt-3 text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl">{fmtKpi(k)}</div>
                    <div className="mt-1.5 flex items-end justify-between gap-2">
                      <span className={`text-xs font-medium ${k.change === null ? "text-white/40" : k.change >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                        {k.change === null ? "no prior data" : `${k.change >= 0 ? "▲" : "▼"} ${Math.abs(k.change)}${k.unit === "%" ? " pts" : "%"}`}
                      </span>
                      <span className="hidden h-8 w-20 sm:block">
                        <Sparkline values={spark[key as keyof typeof spark] ?? []} color={key === "returning_share" ? "#7dd3fc" : "#72d2b4"} />
                      </span>
                    </div>
                  </>
                ) : (
                  <Skeleton className="mt-3 h-12 bg-white/10" />
                )}
              </div>
            );
          })}
        </div>
      </section>

      <SetupChecklist />

      <div className="grid gap-4 xl:grid-cols-3">
        <Card
          className="xl:col-span-2"
          title={metric === "revenue" ? "Revenue" : "Visits"}
          description={metric === "revenue" ? "Paid bills per day, all members and walk-ins" : "Bills per day: returning members, new members and walk-ins"}
          action={<Segmented label="Metric" value={metric} onChange={setMetric} options={[{ value: "revenue", label: "Revenue" }, { value: "visits", label: "Visits" }]} />}
        >
          {ov.data ? (
            <>
              <TimeChart
                ariaLabel={`${metric} per day`}
                labels={ov.data.series.map((s) => s.day)}
                formatX={shortDate}
                formatY={metric === "revenue" ? compactRupees : (v) => String(Math.round(v))}
                series={
                  metric === "revenue"
                    ? [{ key: "rev", label: "Revenue", color: PALETTE.brand, values: ov.data.series.map((s) => s.revenue) }]
                    : [
                        { key: "ret", label: "Returning", color: PALETTE.brand, values: ov.data.series.map((s) => s.returning), type: "bar" },
                        { key: "newm", label: "New members", color: PALETTE.brandSoft, values: ov.data.series.map((s) => s.member_bills - s.returning), type: "bar" },
                        { key: "walk", label: "Walk-ins", color: "#d6d3d1", values: ov.data.series.map((s) => s.bills - s.member_bills), type: "bar" },
                      ]
                }
              />
              {metric === "visits" && <Legend items={[{ label: "Returning members", color: PALETTE.brand }, { label: "New members", color: PALETTE.brandSoft }, { label: "Walk-ins (no phone)", color: "#d6d3d1" }]} />}
            </>
          ) : (
            <Skeleton className="h-[260px]" />
          )}
        </Card>

        <Card title="Happening now" description="Latest activity across your outlets" action={<Link href="/app/guests" className="text-sm font-medium text-brand-700 hover:underline">All guests</Link>}>
          <ul className="-my-1 flex flex-col">
            {act.data?.items.slice(0, 8).map((a, i) => (
              <li key={i} className="flex items-start gap-3 py-2">
                <span className={cx("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full", ACT[a.kind].tone)}>{ACT[a.kind].icon}</span>
                <div className="min-w-0 flex-1 text-sm">
                  <p className="truncate">
                    <span className="font-medium text-stone-900">{a.title}</span> <span className="text-stone-500">{ACT[a.kind].verb}</span>
                    {a.kind === "feedback" && a.amount ? (
                      <span className="ml-1 align-middle">
                        <Stars value={a.amount} />
                      </span>
                    ) : null}
                  </p>
                  <p className="truncate text-xs text-stone-500">
                    {a.kind === "bill" || a.kind === "redeem" ? `${a.amount ? rupees(a.amount) : ""} · ${a.detail ?? ""}` : a.kind === "join" ? `via ${a.detail}` : (a.detail ?? "No comment")}
                  </p>
                </div>
                <span className="shrink-0 text-xs text-stone-400">{timeAgo(a.at)}</span>
              </li>
            ))}
            {!act.data && Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="my-2 h-9" />)}
          </ul>
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(["avg_bill", "member_share", "rewards_used", "rating"] as const).map((key) => {
          const k = kpi(key);
          if (!k) return <Skeleton key={key} className="h-[100px] rounded-xl" />;
          return <Kpi key={key} icon={KPI_ICON[key]} label={k.label} value={fmtKpi(k)} explain={k.explain} delta={<Delta value={k.change} unit={k.unit === "%" ? "pts" : k.unit === "rating" ? "" : "%"} suffix={`vs prev ${days}d`} />} />;
        })}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2" title="Guest health" description={`${totalGuests.toLocaleString("en-IN")} members grouped by how recently and how often they visit`} action={<Link href="/app/segments" className="text-sm font-medium text-brand-700 hover:underline">All segments</Link>}>
          {segments.length > 0 ? (
            <>
              <div className="flex h-3 overflow-hidden rounded-full" role="img" aria-label="Guests by segment">
                {segments.filter((s) => s.guests > 0).map((s) => (
                  <div key={s.key} title={`${s.label}: ${s.guests}`} style={{ width: `${(s.guests / Math.max(1, totalGuests)) * 100}%`, background: SEGMENT_COLORS[s.key] }} />
                ))}
              </div>
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-stone-600">
                {segments.filter((s) => s.guests > 0).map((s) => (
                  <Link key={s.key} href={`/app/guests?segment=${s.key}`} className="flex items-center gap-1.5 hover:text-stone-900">
                    <span className="size-2.5 rounded-sm" style={{ background: SEGMENT_COLORS[s.key] }} />
                    {s.label} <span className="font-medium tabular-nums text-stone-900">{s.guests}</span>
                  </Link>
                ))}
              </div>
              {focus.length > 0 && (
                <div className="mt-5 grid gap-3 sm:grid-cols-3">
                  {focus.map((s) => (
                    <div key={s.key} className="flex flex-col rounded-lg bg-stone-50 p-3.5 ring-1 ring-stone-200/70">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium">{s.label}</span>
                        <Badge tone={s.key === "cant_lose" ? "bad" : "warn"}>{s.guests}</Badge>
                      </div>
                      <p className="mt-1 flex-1 text-xs text-stone-500">{s.action}</p>
                      <Link href={`/app/campaigns/new?segment=${s.key}`} className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
                        Message {s.reachable} reachable <ArrowRight className="size-3.5" />
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <Skeleton className="h-24" />
          )}
        </Card>

        <div className="flex flex-col gap-4">
          {lastSent && report.data && (
            <Card title="Last campaign" description={lastSent.name} action={<Link href={`/app/campaigns/${lastSent.id}`} className="text-sm font-medium text-brand-700 hover:underline">Report</Link>}>
              <div className="text-xs text-stone-500">Extra revenue it caused</div>
              <div className="text-2xl font-semibold tabular-nums">{report.data.lift.incrementalRevenuePaise === null ? "—" : rupees(report.data.lift.incrementalRevenuePaise)}</div>
              <p className="mt-1 text-xs text-stone-500">
                for {rupees(report.data.costPaise)} spent{report.data.lift.incrementalRoi !== null ? ` · ₹${report.data.lift.incrementalRoi} back per ₹1` : ""}. Measured against a test group that wasn&apos;t messaged.
              </p>
            </Card>
          )}
          {liab.data?.programs[0] && (
            <Card title="Rewards you owe" action={<Badge tone={liab.data.programs[0].warning ? "bad" : "good"} dot>{liab.data.programs[0].warning ? "Over limit" : "Healthy"}</Badge>}>
              <div className="text-2xl font-semibold tabular-nums">{rupees(liab.data.programs[0].outstandingValuePaise)}</div>
              <p className="text-xs text-stone-500">if every guest redeemed today · {rupees(liab.data.programs[0].expiringSoonValuePaise)} expiring in 30 days</p>
              <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
                <div className="rounded-lg bg-stone-50 p-2.5">
                  <div className="text-xs text-stone-500">Redemption rate</div>
                  <div className="font-semibold">{(liab.data.programs[0].redemptionRateBps / 100).toFixed(1)}%</div>
                </div>
                <div className="rounded-lg bg-stone-50 p-2.5">
                  <div className="text-xs text-stone-500">Cost of revenue</div>
                  <div className="font-semibold">{(liab.data.programs[0].rewardCostBps / 100).toFixed(1)}%</div>
                </div>
              </div>
            </Card>
          )}
          <Card padded>
            <div className="flex items-center gap-3">
              <span className="flex size-10 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
                <QrCode className="size-5" />
              </span>
              <div className="flex-1 text-sm">
                <div className="font-medium">Table QR codes</div>
                <div className="text-xs text-stone-500">Let guests join and leave feedback on their own.</div>
              </div>
              <Link href="/app/settings?tab=outlets">
                <Button variant="secondary" size="sm" icon={<Send className="size-3.5" />}>
                  Print
                </Button>
              </Link>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
