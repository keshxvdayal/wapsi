"use client";
import { Badge, Button, Card, EmptyState, Field, Input, Kpi, Modal, PageHeader, Select, Skeleton, Switch, Tabs, useToast } from "@wapsi/ui";
import { Gift, IndianRupee, Plus, Tag, TicketPercent, Users } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { api, errorMessage, istDate, rupees, useApi } from "@/lib/client";
import { can, useSession } from "@/lib/session";

interface Offer {
  id: string;
  code: string;
  title: string;
  kind: "percent" | "flat" | "free_item";
  percent_bps: number | null;
  flat_paise: number | null;
  free_item: string | null;
  max_discount_paise: number | null;
  min_bill_paise: number;
  ends_at: string | null;
  per_guest_limit: number;
  total_limit: number | null;
  uses: number;
  active: boolean;
  discount_total: number;
  revenue: number;
}
interface Item { id: string; name: string; description: string; emoji: string; cost_units: number; value_paise: number; active: boolean; redeemed: number }

function offerLabel(o: Offer) {
  return o.kind === "percent" ? `${(o.percent_bps ?? 0) / 100}% off` : o.kind === "flat" ? `${rupees(o.flat_paise ?? 0)} off` : `Free ${o.free_item}`;
}

function OffersTab() {
  const session = useSession();
  const toast = useToast();
  const list = useApi<{ offers: Offer[] }>("/offers");
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ code: "", title: "", kind: "percent", value: "", freeItem: "", max: "", min: "", ends: "", perGuest: "1", total: "" });
  const [busy, setBusy] = useState(false);
  const offers = list.data?.offers ?? [];
  const totals = offers.reduce((a, o) => ({ uses: a.uses + o.uses, discount: a.discount + Number(o.discount_total), revenue: a.revenue + Number(o.revenue) }), { uses: 0, discount: 0, revenue: 0 });

  async function save() {
    setBusy(true);
    try {
      await api.post("/offers", {
        code: f.code,
        title: f.title || f.code,
        kind: f.kind,
        ...(f.kind === "percent" ? { percentBps: Math.round(Number(f.value) * 100) } : f.kind === "flat" ? { flatPaise: Math.round(Number(f.value) * 100) } : { freeItem: f.freeItem }),
        ...(f.max ? { maxDiscountPaise: Math.round(Number(f.max) * 100) } : {}),
        ...(f.min ? { minBillPaise: Math.round(Number(f.min) * 100) } : {}),
        ...(f.ends ? { endsAt: new Date(`${f.ends}T23:59:00+05:30`).toISOString() } : {}),
        perGuestLimit: Number(f.perGuest) || 1,
        ...(f.total ? { totalLimit: Number(f.total) } : {}),
      });
      toast("good", "Offer created. Staff can apply the code at the counter.");
      setOpen(false);
      await list.reload();
    } catch (e) {
      toast("bad", errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi icon={<TicketPercent />} label="Live offers" value={offers.filter((o) => o.active).length} />
        <Kpi icon={<Users />} label="Times used" value={totals.uses} />
        <Kpi icon={<IndianRupee />} label="Bills with an offer" value={rupees(totals.revenue)} />
        <Kpi icon={<Tag />} label="Discount given" value={rupees(totals.discount)} />
      </div>
      <div className="mb-4 flex justify-end">
        {can(session.role, "manage") && (
          <Button icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>
            New offer
          </Button>
        )}
      </div>
      {list.data && offers.length === 0 && <EmptyState icon={<TicketPercent className="size-6" />} title="No offers yet" body="Create a code like WELCOME20 and put it in your WhatsApp messages. Staff apply it at the counter and you see exactly how often it's used." />}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {!list.data && Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-48 rounded-2xl" />)}
        {offers.map((o) => (
          <Card key={o.id} className="relative overflow-hidden">
            <div aria-hidden className="absolute -top-10 -right-10 size-32 rounded-full bg-brand-100/60" />
            <div className="relative flex items-start justify-between gap-3">
              <div>
                <div className="font-mono text-xs font-semibold tracking-widest text-brand-700">{o.code}</div>
                <div className="mt-1 text-2xl font-semibold tracking-tight">{offerLabel(o)}</div>
                <div className="text-sm text-stone-600">{o.title}</div>
              </div>
              <Switch checked={o.active} disabled={!can(session.role, "manage")} onChange={async (v) => { await api.post(`/offers/${o.id}/active`, { active: v }); await list.reload(); }} label={<span className="sr-only">Active</span>} />
            </div>
            <div className="relative mt-4 flex flex-wrap gap-1.5">
              {o.min_bill_paise > 0 && <Badge>Min bill {rupees(o.min_bill_paise)}</Badge>}
              {o.max_discount_paise && <Badge>Up to {rupees(o.max_discount_paise)}</Badge>}
              <Badge>{o.per_guest_limit}× per guest</Badge>
              {o.ends_at && <Badge tone={new Date(o.ends_at) < new Date() ? "bad" : "warn"}>Ends {istDate(o.ends_at)}</Badge>}
            </div>
            <div className="relative mt-5 grid grid-cols-2 gap-3 border-t border-stone-100 pt-4 text-sm">
              <div>
                <div className="text-xs text-stone-500">Used</div>
                <div className="font-semibold tabular-nums">
                  {o.uses}
                  {o.total_limit ? ` / ${o.total_limit}` : ""}
                </div>
              </div>
              <div>
                <div className="text-xs text-stone-500">Discount given</div>
                <div className="font-semibold tabular-nums">{rupees(Number(o.discount_total))}</div>
              </div>
            </div>
          </Card>
        ))}
      </div>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        size="lg"
        title="New offer"
        description="A code staff can apply at the counter. Limits are enforced automatically."
        footer={
          <Button onClick={save} loading={busy} disabled={!f.code || (f.kind !== "free_item" ? !f.value : !f.freeItem)}>
            Create offer
          </Button>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Code" hint="Letters and numbers, e.g. WELCOME20" htmlFor="oc">
            <Input id="oc" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} className="font-mono tracking-widest" />
          </Field>
          <Field label="Name" htmlFor="ot">
            <Input id="ot" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Welcome back offer" />
          </Field>
          <Field label="Type" htmlFor="ok">
            <Select id="ok" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
              <option value="percent">% off the bill</option>
              <option value="flat">₹ off the bill</option>
              <option value="free_item">A free item</option>
            </Select>
          </Field>
          {f.kind === "free_item" ? (
            <Field label="Free item" htmlFor="of">
              <Input id="of" value={f.freeItem} onChange={(e) => setF({ ...f, freeItem: e.target.value })} placeholder="Brownie" />
            </Field>
          ) : (
            <Field label={f.kind === "percent" ? "Percent off" : "Amount off"} htmlFor="ov">
              <Input id="ov" inputMode="decimal" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} suffix={f.kind === "percent" ? "%" : "₹"} />
            </Field>
          )}
          {f.kind === "percent" && (
            <Field label="Maximum discount (optional)" htmlFor="om">
              <Input id="om" inputMode="numeric" value={f.max} onChange={(e) => setF({ ...f, max: e.target.value })} suffix="₹" />
            </Field>
          )}
          <Field label="Minimum bill (optional)" htmlFor="omb">
            <Input id="omb" inputMode="numeric" value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })} suffix="₹" />
          </Field>
          <Field label="Uses per guest" htmlFor="opg">
            <Input id="opg" inputMode="numeric" value={f.perGuest} onChange={(e) => setF({ ...f, perGuest: e.target.value })} />
          </Field>
          <Field label="Total uses (optional)" htmlFor="otl">
            <Input id="otl" inputMode="numeric" value={f.total} onChange={(e) => setF({ ...f, total: e.target.value })} />
          </Field>
          <Field label="Last day (optional)" htmlFor="oe">
            <Input id="oe" type="date" value={f.ends} onChange={(e) => setF({ ...f, ends: e.target.value })} />
          </Field>
        </div>
      </Modal>
    </div>
  );
}

function CatalogueTab() {
  const session = useSession();
  const toast = useToast();
  const items = useApi<{ items: Item[] }>("/reward-items");
  const [edit, setEdit] = useState<Partial<Item> | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!edit) return;
    setBusy(true);
    try {
      const body = { name: edit.name, description: edit.description ?? "", emoji: edit.emoji || "🎁", costUnits: Number(edit.cost_units), valuePaise: Number(edit.value_paise ?? 0), active: edit.active ?? true };
      if (edit.id) await api.put(`/reward-items/${edit.id}`, body);
      else await api.post("/reward-items", body);
      toast("good", "Reward saved");
      setEdit(null);
      await items.reload();
    } catch (e) {
      toast("bad", errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="max-w-xl text-sm text-stone-600">Named rewards guests can pick at the counter, like a free coffee for 150 points. Easier to understand than &ldquo;₹ off&rdquo; and often cheaper for you.</p>
        {can(session.role, "manage") && (
          <Button icon={<Plus className="size-4" />} onClick={() => setEdit({ emoji: "☕", active: true })}>
            Add reward
          </Button>
        )}
      </div>
      {items.data?.items.length === 0 && <EmptyState icon={<Gift className="size-6" />} title="No catalogue rewards yet" body="Add two or three favourites. They appear on the counter screen when a guest has enough points." />}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {items.data?.items.map((it) => (
          <button key={it.id} onClick={() => can(session.role, "manage") && setEdit(it)} className="animate-rise rounded-2xl bg-white p-5 text-left shadow-card ring-1 ring-stone-900/5 transition hover:-translate-y-0.5 hover:shadow-lift">
            <div className="flex items-start justify-between">
              <span className="text-4xl">{it.emoji}</span>
              {!it.active && <Badge>Hidden</Badge>}
            </div>
            <div className="mt-4 font-semibold">{it.name}</div>
            <div className="text-sm text-stone-500">{it.description || `Worth ${rupees(it.value_paise)}`}</div>
            <div className="mt-4 flex items-end justify-between">
              <span className="rounded-full bg-brand-50 px-2.5 py-1 text-sm font-semibold text-brand-800 ring-1 ring-brand-100">{it.cost_units} pts</span>
              <span className="text-xs text-stone-500">{it.redeemed} redeemed</span>
            </div>
          </button>
        ))}
      </div>
      <Modal open={Boolean(edit)} onClose={() => setEdit(null)} title={edit?.id ? "Edit reward" : "Add reward"} footer={<Button onClick={save} loading={busy} disabled={!edit?.name || !edit?.cost_units}>Save</Button>}>
        {edit && (
          <div className="grid grid-cols-[80px_1fr] gap-4">
            <Field label="Icon" htmlFor="re">
              <Input id="re" value={edit.emoji ?? ""} onChange={(e) => setEdit({ ...edit, emoji: e.target.value })} className="text-center text-2xl" />
            </Field>
            <Field label="Name" htmlFor="rn">
              <Input id="rn" value={edit.name ?? ""} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Free filter coffee" />
            </Field>
            <Field label="Points" htmlFor="rc" className="col-span-2 sm:col-span-1">
              <Input id="rc" inputMode="numeric" value={edit.cost_units ?? ""} onChange={(e) => setEdit({ ...edit, cost_units: Number(e.target.value.replace(/\D/g, "")) })} />
            </Field>
            <Field label="Cost to you (₹)" hint="For your reports" htmlFor="rv" className="col-span-2 sm:col-span-1">
              <Input id="rv" inputMode="numeric" value={edit.value_paise ? edit.value_paise / 100 : ""} onChange={(e) => setEdit({ ...edit, value_paise: Number(e.target.value.replace(/\D/g, "")) * 100 })} />
            </Field>
            <Field label="Short description" htmlFor="rd" className="col-span-2">
              <Input id="rd" value={edit.description ?? ""} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
            </Field>
            <div className="col-span-2">
              <Switch checked={edit.active ?? true} onChange={(v) => setEdit({ ...edit, active: v })} label="Show at the counter" />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function OffersInner() {
  const params = useSearchParams();
  const router = useRouter();
  const tab = (params.get("tab") as "offers" | "catalogue") ?? "offers";
  return (
    <div>
      <PageHeader eyebrow="Grow" title="Offers & rewards" description="Offer codes for campaigns and the counter, and a menu of rewards guests can spend their points on." />
      <Tabs className="mb-6" value={tab} onChange={(v) => router.replace(`/app/offers?tab=${v}`)} tabs={[{ value: "offers", label: "Offer codes" }, { value: "catalogue", label: "Rewards catalogue" }]} />
      {tab === "offers" ? <OffersTab /> : <CatalogueTab />}
    </div>
  );
}

export default function Offers() {
  return (
    <Suspense>
      <OffersInner />
    </Suspense>
  );
}
