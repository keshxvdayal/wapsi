"use client";
import { Badge, Button, Card, Kpi, Notice, Skeleton, useToast, type Tone } from "@wapsi/ui";
import { ArrowLeft, CheckCheck, FlaskConical, IndianRupee, Send, TrendingUp, Users } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { api, errorMessage, ist, rupees, useApi } from "@/lib/client";

interface Report {
  campaign: { id: string; name: string; status: string; startedAt: string | null; holdoutBps: number };
  attributionDays: number;
  windowComplete: boolean;
  delivery: Record<string, number>;
  costPaise: number;
  holdoutWarning: string | null;
  lift: {
    treatedRateBps: number;
    controlRateBps: number | null;
    attributedRevenuePaise: number;
    incrementalRevenuePaise: number | null;
    incrementalVisits: number | null;
    confidence: "likely_real" | "possible" | "too_early" | "no_control";
    incrementalRoi: number | null;
    explanation: string;
  };
}

const CONF: Record<Report["lift"]["confidence"], { label: string; tone: Tone; help: string }> = {
  likely_real: { label: "Likely a real effect", tone: "good", help: "The difference is very unlikely to be chance." },
  possible: { label: "Possibly real", tone: "info", help: "Promising, but give it more time or a bigger audience." },
  too_early: { label: "Too early to tell", tone: "neutral", help: "The groups are small or the difference is within normal variation." },
  no_control: { label: "No test group", tone: "warn", help: "Without a test group we can't tell what the message caused." },
};

const DELIVERY: [string, string][] = [
  ["sent", "Sent"],
  ["delivered", "Delivered"],
  ["read", "Read"],
  ["failed", "Failed (refunded)"],
  ["skipped_budget", "Skipped: budget"],
  ["holdout", "Test group"],
  ["suppressed", "Skipped: no consent / recently messaged"],
];

export default function CampaignReport() {
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const r = useApi<Report>(`/campaigns/${id}/report`, [id]);
  if (r.error) return <Notice tone="bad">{errorMessage(r.error)}</Notice>;
  if (!r.data) return <Skeleton className="h-96 rounded-xl" />;
  const { campaign, lift } = r.data;
  const pct = (bps: number | null) => (bps === null ? "—" : `${(bps / 100).toFixed(1)}%`);
  const d = r.data.delivery;
  const messaged = (d.sent ?? 0) + (d.delivered ?? 0) + (d.read ?? 0);
  const maxRate = Math.max(lift.treatedRateBps, lift.controlRateBps ?? 0, 1);

  async function approve() {
    try {
      await api.post(`/campaigns/${id}/approve`);
      toast("good", "Approved. Sending now.");
      await r.reload();
    } catch (e) {
      toast("bad", errorMessage(e));
    }
  }

  return (
    <div>
      <Link href="/app/campaigns" className="mb-4 inline-flex items-center gap-1.5 text-sm text-stone-500 hover:text-stone-900">
        <ArrowLeft className="size-4" /> Campaigns
      </Link>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{campaign.name}</h1>
          <p className="mt-1 text-sm text-stone-500">{campaign.startedAt ? `Sent ${ist(campaign.startedAt)} · visits counted for ${r.data.attributionDays} days after` : "Not sent yet"}</p>
        </div>
        {campaign.status === "draft" ? (
          <Button onClick={approve} icon={<Send className="size-4" />}>
            Approve and send
          </Button>
        ) : (
          <Badge tone={CONF[lift.confidence].tone} dot>
            {CONF[lift.confidence].label}
          </Badge>
        )}
      </div>
      {!r.data.windowComplete && campaign.status !== "draft" && (
        <div className="mb-4">
          <Notice>Results are still coming in. Guests have {r.data.attributionDays} days to visit after the message.</Notice>
        </div>
      )}

      {(lift.confidence === "too_early" || lift.confidence === "possible") && campaign.status !== "draft" && (
        <p className="mb-2 text-xs text-stone-500">Greyed numbers aren&apos;t reliable yet: {CONF[lift.confidence].help.toLowerCase()}</p>
      )}
      <div className={`grid grid-cols-2 gap-3 lg:grid-cols-4 ${lift.confidence === "too_early" ? "[&_.text-2xl]:text-stone-400" : ""}`}>
        <Kpi icon={<TrendingUp className="size-3.5" />} label="Extra revenue caused" value={lift.incrementalRevenuePaise === null ? "—" : rupees(lift.incrementalRevenuePaise)} explain="Messaged guests compared with the test group. This is the campaign's real impact." />
        <Kpi icon={<IndianRupee className="size-3.5" />} label="Spent" value={rupees(r.data.costPaise)} explain="WhatsApp charges before GST, after refunds." />
        <Kpi icon={<TrendingUp className="size-3.5" />} label="Return per ₹1" value={lift.incrementalRoi === null ? "—" : `₹${lift.incrementalRoi}`} />
        <Kpi icon={<Users className="size-3.5" />} label="Extra visits" value={lift.incrementalVisits ?? "—"} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2" title="Did it work?" action={<FlaskConical className="size-4 text-stone-400" />}>
          <p className="text-[15px] leading-relaxed text-stone-800">{lift.explanation}</p>
          <div className="mt-5 flex flex-col gap-3">
            {[
              { label: "Messaged guests who came back", v: lift.treatedRateBps, color: "bg-brand-600" },
              { label: "Test group who came back anyway", v: lift.controlRateBps, color: "bg-stone-400" },
            ].map((x) => (
              <div key={x.label}>
                <div className="mb-1 flex justify-between text-sm">
                  <span className="text-stone-600">{x.label}</span>
                  <span className="font-semibold tabular-nums">{pct(x.v)}</span>
                </div>
                <div className="h-3 overflow-hidden rounded-full bg-stone-100">
                  <div className={`h-full rounded-full ${x.color}`} style={{ width: `${((x.v ?? 0) / maxRate) * 100}%` }} />
                </div>
              </div>
            ))}
          </div>
          <p className="mt-4 text-xs text-stone-500">{CONF[lift.confidence].help}</p>
          <div className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-950 ring-1 ring-amber-200">
            <strong>Revenue from messaged guests: {rupees(lift.attributedRevenuePaise)}.</strong> That counts everything they spent, including visits that would have happened anyway, so it isn&apos;t the campaign&apos;s impact. Use &ldquo;Extra revenue caused&rdquo; above.
          </div>
          {r.data.holdoutWarning && (
            <div className="mt-3">
              <Notice tone="warn">{r.data.holdoutWarning}</Notice>
            </div>
          )}
        </Card>
        <Card title="Delivery" action={<CheckCheck className="size-4 text-stone-400" />}>
          <div className="mb-3 text-3xl font-semibold tabular-nums">{messaged}</div>
          <p className="-mt-2 mb-4 text-xs text-stone-500">messages sent</p>
          <ul className="flex flex-col gap-2 text-sm">
            {DELIVERY.filter(([k]) => d[k]).map(([k, label]) => (
              <li key={k} className="flex justify-between">
                <span className="text-stone-600">{label}</span>
                <span className="tabular-nums font-medium">{d[k]}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
