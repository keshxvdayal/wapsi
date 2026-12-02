"use client";
import { Avatar, Badge, Button, Card, EmptyState, Field, Input, Kpi, Modal, PageHeader, Skeleton, Switch, Table, Td, Th, useToast } from "@wapsi/ui";
import { CalendarClock, Crown, IndianRupee, Plus, Users } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { api, errorMessage, istDate, rupees, timeAgo, useApi } from "@/lib/client";
import { can, useSession } from "@/lib/session";

interface Plan { id: string; name: string; price_paise: number; duration_days: number; discount_bps: number; points_multiplier_bps: number; perks: string; active: boolean; active_members: number; revenue: number }
interface Overview {
  plans: Plan[];
  active: number;
  revenue_30: number;
  expiring_14: number;
  recent: { id: string; plan_name: string; guest_id: string; guest_name: string | null; phone_last4: string; paid_paise: number; payment_method: string; ends_at: string; created_at: string }[];
}

const GRADIENTS = ["from-brand-600 to-cocoa-900", "from-amber-500 to-orange-700", "from-indigo-500 to-violet-800", "from-rose-500 to-pink-800"];

export default function Memberships() {
  const session = useSession();
  const toast = useToast();
  const o = useApi<Overview>("/memberships");
  const [edit, setEdit] = useState<{ id?: string; name: string; price: string; days: string; discount: string; multiplier: string; perks: string; active: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!edit) return;
    setBusy(true);
    try {
      const body = { name: edit.name, pricePaise: Math.round(Number(edit.price) * 100), durationDays: Number(edit.days), discountBps: Math.round(Number(edit.discount || 0) * 100), pointsMultiplierBps: Math.round(Number(edit.multiplier || 1) * 10000), perks: edit.perks, active: edit.active };
      if (edit.id) await api.put(`/membership-plans/${edit.id}`, body);
      else await api.post("/membership-plans", body);
      toast("good", "Plan saved. Staff can sell it from the counter.");
      setEdit(null);
      await o.reload();
    } catch (e) {
      toast("bad", errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow="Grow"
        title="Memberships"
        description="Guests pay once for perks like 10% off and double points. Money up front, and members come back to make it worth it."
        actions={can(session.role, "manage") && <Button icon={<Plus className="size-4" />} onClick={() => setEdit({ name: "", price: "499", days: "30", discount: "10", multiplier: "2", perks: "", active: true })}>New plan</Button>}
      />
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-3">
        <Kpi icon={<Users />} label="Active members" value={o.data?.active ?? "…"} />
        <Kpi icon={<IndianRupee />} label="Sold in 30 days" value={o.data ? rupees(Number(o.data.revenue_30)) : "…"} />
        <Kpi icon={<CalendarClock />} label="Renewing in 14 days" value={o.data?.expiring_14 ?? "…"} />
      </div>

      {o.data && o.data.plans.length === 0 && <EmptyState icon={<Crown className="size-6" />} title="No membership plans yet" body="Try a monthly club: ₹499 for 10% off and double points. Regulars love it, and you get paid up front." />}
      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        {!o.data && Array.from({ length: 2 }, (_, i) => <Skeleton key={i} className="h-64 rounded-3xl" />)}
        {o.data?.plans.map((p, i) => (
          <button
            key={p.id}
            onClick={() => can(session.role, "manage") && setEdit({ id: p.id, name: p.name, price: String(p.price_paise / 100), days: String(p.duration_days), discount: String(p.discount_bps / 100), multiplier: String(p.points_multiplier_bps / 10000), perks: p.perks, active: p.active })}
            className={`animate-rise relative overflow-hidden rounded-3xl bg-linear-to-br p-6 text-left text-white shadow-lift transition hover:-translate-y-0.5 ${GRADIENTS[i % GRADIENTS.length]}`}
          >
            <div aria-hidden className="absolute -top-16 -right-16 size-48 rounded-full bg-white/10" />
            <div className="relative flex items-start justify-between">
              <Crown className="size-6 text-white/80" />
              {!p.active && <Badge>Not on sale</Badge>}
            </div>
            <div className="relative mt-6 text-sm font-semibold tracking-widest text-white/70 uppercase">{p.name}</div>
            <div className="relative mt-1 text-4xl font-semibold tracking-tight">{rupees(p.price_paise)}</div>
            <div className="relative text-sm text-white/70">for {p.duration_days} days</div>
            <ul className="relative mt-4 space-y-1 text-sm text-white/90">
              {p.discount_bps > 0 && <li>• {p.discount_bps / 100}% off every bill</li>}
              {p.points_multiplier_bps > 10000 && <li>• {p.points_multiplier_bps / 10000}× points</li>}
              {p.perks && <li>• {p.perks}</li>}
            </ul>
            <div className="relative mt-6 flex gap-6 border-t border-white/15 pt-4 text-sm">
              <div>
                <div className="text-white/60">Members</div>
                <div className="text-lg font-semibold">{p.active_members}</div>
              </div>
              <div>
                <div className="text-white/60">Sold</div>
                <div className="text-lg font-semibold">{rupees(Number(p.revenue))}</div>
              </div>
            </div>
          </button>
        ))}
      </div>

      <Card title="Recent sales" className="mt-6" padded={false} action={<span className="text-xs text-stone-500">Sell from the counter screen</span>}>
        <Table>
          <thead>
            <tr>
              <Th>Guest</Th>
              <Th>Plan</Th>
              <Th align="right">Paid</Th>
              <Th className="hidden sm:table-cell">Paid by</Th>
              <Th>Valid until</Th>
              <Th className="hidden md:table-cell">Sold</Th>
            </tr>
          </thead>
          <tbody>
            {o.data?.recent.map((m) => (
              <tr key={m.id}>
                <Td>
                  <Link href={`/app/guests/${m.guest_id}`} className="flex items-center gap-2.5 font-medium hover:text-brand-700">
                    <Avatar name={m.guest_name} size="sm" /> {m.guest_name ?? `●●${m.phone_last4}`}
                  </Link>
                </Td>
                <Td>{m.plan_name}</Td>
                <Td align="right">{rupees(m.paid_paise)}</Td>
                <Td className="hidden uppercase sm:table-cell">{m.payment_method}</Td>
                <Td>{istDate(m.ends_at)}</Td>
                <Td className="hidden text-stone-500 md:table-cell">{timeAgo(m.created_at)}</Td>
              </tr>
            ))}
            {o.data?.recent.length === 0 && (
              <tr>
                <td colSpan={6} className="p-5 text-sm text-stone-500">
                  No sales yet.
                </td>
              </tr>
            )}
          </tbody>
        </Table>
      </Card>

      <Modal open={Boolean(edit)} onClose={() => setEdit(null)} title={edit?.id ? "Edit plan" : "New membership plan"} footer={<Button onClick={save} loading={busy} disabled={!edit?.name || !Number(edit?.price)}>Save plan</Button>}>
        {edit && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" htmlFor="pn" className="sm:col-span-2">
              <Input id="pn" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Chai Club" />
            </Field>
            <Field label="Price" htmlFor="pp">
              <Input id="pp" inputMode="numeric" value={edit.price} onChange={(e) => setEdit({ ...edit, price: e.target.value })} suffix="₹" />
            </Field>
            <Field label="Lasts" htmlFor="pd">
              <Input id="pd" inputMode="numeric" value={edit.days} onChange={(e) => setEdit({ ...edit, days: e.target.value })} suffix="days" />
            </Field>
            <Field label="Discount on every bill" htmlFor="pdi">
              <Input id="pdi" inputMode="decimal" value={edit.discount} onChange={(e) => setEdit({ ...edit, discount: e.target.value })} suffix="%" />
            </Field>
            <Field label="Points multiplier" htmlFor="pm">
              <Input id="pm" inputMode="decimal" value={edit.multiplier} onChange={(e) => setEdit({ ...edit, multiplier: e.target.value })} suffix="×" />
            </Field>
            <Field label="Other perks" htmlFor="pk" className="sm:col-span-2">
              <Input id="pk" value={edit.perks} onChange={(e) => setEdit({ ...edit, perks: e.target.value })} placeholder="Free refill on filter coffee" />
            </Field>
            <div className="sm:col-span-2">
              <Switch checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} label="On sale at the counter" />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
