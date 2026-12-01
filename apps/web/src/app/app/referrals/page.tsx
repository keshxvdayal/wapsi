"use client";
import { Avatar, Badge, Button, Card, Field, Input, Kpi, PageHeader, Skeleton, Switch, Table, Td, Th, useToast } from "@wapsi/ui";
import { Gift, IndianRupee, Trophy, UserCheck, UserPlus } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, errorMessage, rupees, timeAgo, useApi } from "@/lib/client";
import { can, useSession } from "@/lib/session";

interface Overview {
  settings: { enabled: boolean; referrer_bonus: number; referee_bonus: number; monthly_cap_per_referrer: number; min_first_bill_paise: number };
  totals: { total: number; pending: number; rewarded: number; rejected: number };
  referredRevenuePaise: number;
  topReferrers: { guest_id: string; name: string | null; phone_last4: string; referrals: number; rewarded: number }[];
  recent: { id: string; status: string; reject_reason: string | null; created_at: string; referrer_name: string | null; referee_name: string | null }[];
}

export default function Referrals() {
  const session = useSession();
  const toast = useToast();
  const o = useApi<Overview>("/referrals");
  const [f, setF] = useState<Overview["settings"] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (o.data) setF(o.data.settings);
  }, [o.data]);

  async function save(patch: Partial<Overview["settings"]>) {
    setBusy(true);
    try {
      await api.put("/referrals/settings", patch);
      toast("good", "Referral settings saved");
      await o.reload();
    } catch (e) {
      toast("bad", errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const d = o.data;
  return (
    <div>
      <PageHeader title="Referrals" description="Guests share their link from their wallet. When a friend makes their first visit, both get points." />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {d ? (
          <>
            <Kpi icon={<UserPlus className="size-3.5" />} label="Friends invited" value={d.totals.total} />
            <Kpi icon={<UserCheck className="size-3.5" />} label="Became guests" value={d.totals.rewarded} />
            <Kpi icon={<IndianRupee className="size-3.5" />} label="Spent by referred guests" value={rupees(d.referredRevenuePaise)} />
            <Kpi icon={<Gift className="size-3.5" />} label="Waiting for first visit" value={d.totals.pending} />
          </>
        ) : (
          Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24 rounded-xl" />)
        )}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card title="Program settings" description="Bonuses are paid in your program's points.">
          {f && (
            <div className="flex flex-col gap-4">
              <Switch checked={f.enabled} disabled={!can(session.role, "manage") || busy} onChange={(v) => save({ enabled: v })} label="Referrals on" description="Shows an invite link in every guest's wallet" />
              <div className="grid grid-cols-2 gap-3">
                <Field label="Bonus for the guest who invites" htmlFor="rb">
                  <Input id="rb" inputMode="numeric" value={f.referrer_bonus} onChange={(e) => setF({ ...f, referrer_bonus: Number(e.target.value.replace(/\D/g, "")) })} />
                </Field>
                <Field label="Bonus for the friend" htmlFor="eb">
                  <Input id="eb" inputMode="numeric" value={f.referee_bonus} onChange={(e) => setF({ ...f, referee_bonus: Number(e.target.value.replace(/\D/g, "")) })} />
                </Field>
              </div>
              <Field label="Max rewarded invites per guest per month" hint="Stops people farming bonuses with fake friends." htmlFor="cap">
                <Input id="cap" inputMode="numeric" value={f.monthly_cap_per_referrer} onChange={(e) => setF({ ...f, monthly_cap_per_referrer: Number(e.target.value.replace(/\D/g, "")) })} />
              </Field>
              <Field label="Friend's first bill must be at least (₹)" htmlFor="min">
                <Input id="min" inputMode="numeric" value={f.min_first_bill_paise / 100} onChange={(e) => setF({ ...f, min_first_bill_paise: Number(e.target.value.replace(/\D/g, "")) * 100 })} />
              </Field>
              <Button onClick={() => save({ referrer_bonus: f.referrer_bonus, referee_bonus: f.referee_bonus, monthly_cap_per_referrer: f.monthly_cap_per_referrer, min_first_bill_paise: f.min_first_bill_paise })} loading={busy} disabled={!can(session.role, "manage")}>
                Save
              </Button>
              <p className="text-xs text-stone-500">Only brand-new guests count, nobody can refer themselves, and every reward is recorded in the ledger.</p>
            </div>
          )}
        </Card>

        <Card title="Top referrers" description="Your best word-of-mouth" className="lg:col-span-2" padded={false}>
          {d && d.topReferrers.length === 0 ? (
            <p className="p-5 text-sm text-stone-500">No referrals yet. Turn referrals on and mention it at the counter.</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Guest</Th>
                  <Th align="right">Invited</Th>
                  <Th align="right">Became guests</Th>
                </tr>
              </thead>
              <tbody>
                {d?.topReferrers.map((r, i) => (
                  <tr key={r.guest_id} className="hover:bg-stone-50">
                    <Td>
                      <Link href={`/app/guests/${r.guest_id}`} className="flex items-center gap-3">
                        <span className="w-5 text-center text-sm text-stone-400 tabular-nums">{i < 3 ? <Trophy className={`mx-auto size-4 ${["text-amber-500", "text-stone-400", "text-orange-700"][i]}`} /> : i + 1}</span>
                        <Avatar name={r.name} size="sm" />
                        <span className="font-medium">{r.name ?? `Guest ●●${r.phone_last4}`}</span>
                      </Link>
                    </Td>
                    <Td align="right">{r.referrals}</Td>
                    <Td align="right">{r.rewarded}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>

      <Card title="Recent referrals" className="mt-4" padded={false}>
        <ul className="divide-y divide-stone-100">
          {d?.recent.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
              <span>
                <strong>{r.referrer_name ?? "A guest"}</strong> invited <strong>{r.referee_name ?? "a friend"}</strong>
                <span className="ml-2 text-xs text-stone-400">{timeAgo(r.created_at)}</span>
              </span>
              <Badge tone={r.status === "rewarded" ? "good" : r.status === "pending" ? "info" : "neutral"} dot>
                {r.status === "rewarded" ? "Both rewarded" : r.status === "pending" ? "Waiting for first visit" : r.reject_reason === "monthly_cap" ? "Over monthly limit" : "Not eligible"}
              </Badge>
            </li>
          ))}
          {d?.recent.length === 0 && <li className="p-5 text-sm text-stone-500">Nothing yet.</li>}
        </ul>
      </Card>
    </div>
  );
}
