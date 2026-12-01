"use client";
import { Avatar, Badge, Button, Card, Field, Input, Modal, Notice, Skeleton, Stars, Switch, Textarea, useToast } from "@wapsi/ui";
import { ArrowLeft, Cake, Coins, Copy, Download, Gift, Gem, MessageSquareHeart, Minus, Plus, Receipt, Trash2, Undo2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { Columns, PALETTE } from "@/components/charts";
import { api, errorMessage, ist, istDate, rupees, timeAgo, useApi } from "@/lib/client";
import { can, useSession } from "@/lib/session";
import { SegmentBadge } from "@/components/SegmentBadge";

interface Profile {
  guest: { id: string; name: string | null; phone: string | null; birthday: string | null; anniversary: string | null; visitCount: number; totalSpendPaise: number; averageOrderPaise: number; lastVisitAt: string | null; firstSeenAt: string; erased: boolean; source: string };
  balance: number;
  programId: string | null;
  unit: "points" | "stamps" | "paise" | null;
  consents: { whatsappMarketing: boolean; whatsappTransactional: boolean };
  bills: { id: string; billed_at: string; total_paise: number; status: string; source: string }[];
  activity: { id: string; kind: string; units: number; note: string | null; created_at: string }[];
  favouriteItems: { name: string; n: number }[];
  rfm: { segment: string; frequency: number; monetary_paise: number; recency_days: number | null } | null;
  feedback: { id: string; rating: number; comment: string | null; tags: string[]; status: string; created_at: string }[];
  referral: { code: string | null; referred: number; rewarded: number; referredBy: { id: string; name: string | null; status: string } | null };
  monthly: { month: string; visits: number; spend: number }[];
  walletUrl: string | null;
}

const KIND: Record<string, { label: string; icon: React.ReactNode }> = {
  earn: { label: "Earned on a visit", icon: <Receipt className="size-3.5" /> },
  bonus: { label: "Bonus", icon: <Gift className="size-3.5" /> },
  redeem: { label: "Used a reward", icon: <Coins className="size-3.5" /> },
  expire: { label: "Expired", icon: <Minus className="size-3.5" /> },
  reverse: { label: "Refund reversal", icon: <Undo2 className="size-3.5" /> },
  adjust: { label: "Manual adjustment", icon: <Gem className="size-3.5" /> },
};

export default function GuestPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const session = useSession();
  const toast = useToast();
  const p = useApi<Profile>(`/guests/${id}`, [id]);
  const [adjust, setAdjust] = useState(false);
  const [erase, setErase] = useState(false);
  const [adj, setAdj] = useState({ units: "", reason: "", dir: 1 });
  const [busy, setBusy] = useState(false);

  if (p.error) return <Notice tone="bad">{errorMessage(p.error)}</Notice>;
  if (!p.data)
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-36 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  const d = p.data;
  const g = d.guest;
  const unitLabel = d.unit === "paise" ? "" : d.unit === "stamps" ? "stamps" : "points";
  const fmtUnits = (n: number) => (d.unit === "paise" ? rupees(n) : `${n.toLocaleString("en-IN")} ${unitLabel}`);

  async function saveConsent(k: "whatsappMarketing" | "whatsappTransactional", v: boolean) {
    try {
      await api.post(`/guests/${id}/consent`, { ...d.consents, [k]: v, ...(k === "whatsappTransactional" && !v ? { whatsappMarketing: false } : {}) });
      toast("good", "Consent updated and logged");
      await p.reload();
    } catch (e) {
      toast("bad", errorMessage(e));
    }
  }

  async function doAdjust() {
    setBusy(true);
    try {
      await api.post(`/guests/${id}/adjust`, { programId: d.programId, units: adj.dir * Number(adj.units), reason: adj.reason, idempotencyKey: crypto.randomUUID() });
      toast("good", "Balance adjusted. It's in the audit log.");
      setAdjust(false);
      setAdj({ units: "", reason: "", dir: 1 });
      await p.reload();
    } catch (e) {
      toast("bad", errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function exportGuest() {
    const data = await api.get(`/guests/${id}/export`);
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: url, download: `guest-${id}.json` }).click();
    URL.revokeObjectURL(url);
  }

  async function doErase() {
    setBusy(true);
    try {
      await api.del(`/guests/${id}`);
      toast("good", "Personal data erased");
      router.replace("/app/guests");
    } catch (e) {
      toast("bad", errorMessage(e));
      setBusy(false);
    }
  }

  const months = (() => {
    const out: { label: string; value: number }[] = [];
    const now = new Date();
    for (let i = 11; i >= 0; i--) {
      const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const key = dt.toISOString().slice(0, 7);
      out.push({ label: dt.toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" }).slice(0, 3), value: d.monthly.find((m) => m.month === key)?.visits ?? 0 });
    }
    return out;
  })();

  return (
    <div>
      <Link href="/app/guests" className="mb-4 inline-flex items-center gap-1.5 text-sm text-stone-500 hover:text-stone-900">
        <ArrowLeft className="size-4" /> Guests
      </Link>

      <Card className="mb-4">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-4">
            <Avatar name={g.erased ? "?" : g.name} size="lg" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-semibold">{g.erased ? "Erased guest" : (g.name ?? "Unnamed guest")}</h1>
                <SegmentBadge segment={d.rfm?.segment ?? null} />
              </div>
              <p className="mt-0.5 font-mono text-sm text-stone-600">{g.phone ?? "—"}</p>
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-500">
                <span>Member since {istDate(g.firstSeenAt)}</span>
                {g.birthday && (
                  <span className="inline-flex items-center gap-1">
                    <Cake className="size-3.5" /> {new Date(`2000-${g.birthday}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })}
                  </span>
                )}
                {d.referral.code && <span>Referral code {d.referral.code}</span>}
              </p>
            </div>
          </div>
          {!g.erased && (
            <div className="flex flex-wrap gap-2">
              {d.walletUrl && (
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<Copy className="size-3.5" />}
                  onClick={async () => {
                    await navigator.clipboard.writeText(d.walletUrl!);
                    toast("good", "Wallet link copied. Share it with the guest.");
                  }}
                >
                  Wallet link
                </Button>
              )}
              {d.programId && can(session.role, "manage") && (
                <Button variant="secondary" size="sm" icon={<Plus className="size-3.5" />} onClick={() => setAdjust(true)}>
                  Adjust balance
                </Button>
              )}
              {can(session.role, "manage") && (
                <Button variant="secondary" size="sm" icon={<Download className="size-3.5" />} onClick={exportGuest}>
                  Export
                </Button>
              )}
              {can(session.role, "manage") && (
                <Button variant="ghost" size="sm" className="text-red-700 hover:bg-red-50" icon={<Trash2 className="size-3.5" />} onClick={() => setErase(true)}>
                  Erase
                </Button>
              )}
            </div>
          )}
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 border-t border-stone-100 pt-5 sm:grid-cols-5">
          {[
            ["Balance", fmtUnits(d.balance)],
            ["Visits", g.visitCount],
            ["Lifetime spend", rupees(g.totalSpendPaise)],
            ["Average bill", rupees(g.averageOrderPaise)],
            ["Last visit", timeAgo(g.lastVisitAt)],
          ].map(([l, v]) => (
            <div key={String(l)}>
              <div className="text-xs text-stone-500">{l}</div>
              <div className="mt-0.5 text-lg font-semibold tabular-nums">{v}</div>
            </div>
          ))}
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card title="Visits, last 12 months">
            <Columns data={months} height={160} color={PALETTE.brand} />
          </Card>
          <Card title="Rewards activity" padded={false}>
            {d.activity.length === 0 ? (
              <p className="p-5 text-sm text-stone-500">No rewards activity yet.</p>
            ) : (
              <ul className="divide-y divide-stone-100">
                {d.activity.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                    <span className="flex size-7 items-center justify-center rounded-full bg-stone-100 text-stone-600">{KIND[a.kind]?.icon}</span>
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-stone-900">{KIND[a.kind]?.label ?? a.kind}</div>
                      <div className="truncate text-xs text-stone-500">
                        {ist(a.created_at)}
                        {a.note ? ` · ${a.note}` : ""}
                      </div>
                    </div>
                    <span className={`font-semibold tabular-nums ${a.units < 0 ? "text-red-700" : "text-emerald-700"}`}>
                      {a.units > 0 ? "+" : "−"}
                      {fmtUnits(Math.abs(a.units))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Recent bills" padded={false}>
            <ul className="divide-y divide-stone-100">
              {d.bills.map((b) => (
                <li key={b.id} className="flex items-center justify-between px-5 py-3 text-sm">
                  <span>
                    {ist(b.billed_at)} {b.status !== "paid" && <Badge tone="warn">{b.status}</Badge>}
                  </span>
                  <span className="font-medium tabular-nums">{rupees(b.total_paise)}</span>
                </li>
              ))}
              {d.bills.length === 0 && <li className="p-5 text-sm text-stone-500">No bills yet.</li>}
            </ul>
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          {!g.erased && (
            <Card title="Messaging permission" description="Changes are logged with who made them.">
              <div className="flex flex-col gap-4">
                <Switch checked={d.consents.whatsappTransactional} onChange={(v) => saveConsent("whatsappTransactional", v)} label="Reward updates" description="Points earned, balance, expiry reminders" />
                <Switch checked={d.consents.whatsappMarketing} disabled={!d.consents.whatsappTransactional} onChange={(v) => saveConsent("whatsappMarketing", v)} label="Offers and campaigns" description="Win-backs, birthdays, festival offers" />
              </div>
            </Card>
          )}
          {d.favouriteItems.length > 0 && (
            <Card title="Usually orders">
              <ul className="flex flex-wrap gap-2">
                {d.favouriteItems.map((f) => (
                  <li key={f.name}>
                    <Badge tone="brand">
                      {f.name} ×{f.n}
                    </Badge>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card title="Referrals">
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <div className="text-xs text-stone-500">Friends invited</div>
                <div className="text-lg font-semibold">{d.referral.referred}</div>
              </div>
              <div>
                <div className="text-xs text-stone-500">Became guests</div>
                <div className="text-lg font-semibold">{d.referral.rewarded}</div>
              </div>
            </div>
            {d.referral.referredBy && (
              <p className="mt-3 text-sm text-stone-600">
                Referred by{" "}
                <Link href={`/app/guests/${d.referral.referredBy.id}`} className="font-medium text-brand-700 hover:underline">
                  {d.referral.referredBy.name ?? "a guest"}
                </Link>
              </p>
            )}
          </Card>
          <Card title="Feedback" action={<MessageSquareHeart className="size-4 text-stone-400" />}>
            {d.feedback.length === 0 ? (
              <p className="text-sm text-stone-500">No feedback from this guest.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {d.feedback.map((f) => (
                  <li key={f.id} className="text-sm">
                    <div className="flex items-center justify-between">
                      <Stars value={f.rating} />
                      <span className="text-xs text-stone-400">{timeAgo(f.created_at)}</span>
                    </div>
                    {f.comment && <p className="mt-1 text-stone-700">“{f.comment}”</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <Modal
        open={adjust}
        onClose={() => setAdjust(false)}
        title="Adjust balance"
        description="For goodwill gestures or corrections. Managers only; recorded in the audit log."
        footer={
          <>
            <Button variant="secondary" onClick={() => setAdjust(false)}>
              Cancel
            </Button>
            <Button onClick={doAdjust} loading={busy} disabled={!Number(adj.units) || adj.reason.length < 5}>
              {adj.dir > 0 ? "Add" : "Remove"} {adj.units || 0} {unitLabel}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-2">
            <Button variant={adj.dir > 0 ? "primary" : "secondary"} onClick={() => setAdj({ ...adj, dir: 1 })} icon={<Plus className="size-4" />}>
              Add
            </Button>
            <Button variant={adj.dir < 0 ? "primary" : "secondary"} onClick={() => setAdj({ ...adj, dir: -1 })} icon={<Minus className="size-4" />}>
              Remove
            </Button>
          </div>
          <Field label={`Amount (${unitLabel || "paise"})`} htmlFor="adj-u">
            <Input id="adj-u" inputMode="numeric" value={adj.units} onChange={(e) => setAdj({ ...adj, units: e.target.value.replace(/\D/g, "") })} />
          </Field>
          <Field label="Reason" hint="At least 5 characters. Shown in the guest's history." htmlFor="adj-r">
            <Textarea id="adj-r" rows={2} value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} placeholder="e.g. Goodwill for a late order" />
          </Field>
        </div>
      </Modal>

      <Modal
        open={erase}
        onClose={() => setErase(false)}
        title="Erase this guest's personal data?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setErase(false)}>
              Keep
            </Button>
            <Button variant="danger" onClick={doErase} loading={busy}>
              Erase permanently
            </Button>
          </>
        }
      >
        <p className="text-sm text-stone-700">Their phone number, name and birthday are removed for good, and they won&apos;t receive any messages. Bills and points stay as anonymous records so your books still balance. This can&apos;t be undone.</p>
      </Modal>
    </div>
  );
}
