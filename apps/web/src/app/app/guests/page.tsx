"use client";
import { Avatar, Badge, Button, Card, Checkbox, cx, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, Table, Td, Th, useToast } from "@wapsi/ui";
import { Search, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { api, errorMessage, rupees, SEGMENT_COLORS, timeAgo, useApi } from "@/lib/client";
import { SegmentBadge } from "@/components/SegmentBadge";
import { useSession } from "@/lib/session";

interface G {
  id: string;
  phone: string | null;
  name: string | null;
  visitCount: number;
  totalSpendPaise: number;
  averageOrderPaise: number;
  lastVisitAt: string | null;
  source: string;
  segment: string | null;
}
interface Seg { key: string; label: string; guests: number }

const SOURCE: Record<string, string> = { counter: "Counter", staff: "Counter", qr: "Table QR", csv: "Import", api: "POS", generic: "POS", petpooja: "Petpooja" };

function AddGuest({ open, onClose }: { open: boolean; onClose: () => void }) {
  const session = useSession();
  const toast = useToast();
  const router = useRouter();
  const [f, setF] = useState({ phone: "", name: "", birthday: "", outletId: session.outlets[0]?.id ?? "", updates: true, offers: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const bd = /^\d{4}-\d{2}-\d{2}$/.test(f.birthday) ? f.birthday.slice(5) : undefined;
      const r = await api.post<{ guest: { id: string }; created: boolean; bonus: number }>("/guests", {
        phone: f.phone,
        name: f.name || undefined,
        birthday: bd,
        outletId: f.outletId,
        consent: { whatsappTransactional: f.updates, whatsappMarketing: f.updates && f.offers },
      });
      toast("good", r.created ? `Guest added${r.bonus ? ` with ${r.bonus} joining bonus` : ""}` : "Guest already exists, details updated");
      onClose();
      router.push(`/app/guests/${r.guest.id}`);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add a guest"
      description="Usually guests join at the counter or by QR. Use this for phone or walk-in sign-ups."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy} disabled={!f.phone}>
            Add guest
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Mobile number" htmlFor="ag-p">
          <Input id="ag-p" type="tel" inputMode="numeric" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="98765 43210" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name" htmlFor="ag-n">
            <Input id="ag-n" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <Field label="Birthday" htmlFor="ag-b">
            <Input id="ag-b" type="date" value={f.birthday} onChange={(e) => setF({ ...f, birthday: e.target.value })} />
          </Field>
        </div>
        {session.outlets.length > 1 && (
          <Field label="Outlet" htmlFor="ag-o">
            <Select id="ag-o" value={f.outletId} onChange={(e) => setF({ ...f, outletId: e.target.value })}>
              {session.outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <div className="flex flex-col gap-2 rounded-lg bg-stone-50 p-3">
          <Checkbox checked={f.updates} onChange={(v) => setF({ ...f, updates: v })} label="Guest agreed to reward updates on WhatsApp" />
          <Checkbox checked={f.offers} disabled={!f.updates} onChange={(v) => setF({ ...f, offers: v })} label="…and to occasional offers" />
        </div>
        {err && <p className="text-sm text-red-700">{err}</p>}
      </div>
    </Modal>
  );
}

function GuestsInner() {
  const params = useSearchParams();
  const router = useRouter();
  const [q, setQ] = useState(params.get("q") ?? "");
  const search = params.get("q") ?? "";
  const segment = params.get("segment") ?? "";
  const [extra, setExtra] = useState<G[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const isPhone = /^\+?\d[\d\s-]{8,}$/.test(search);
  const path = `/guests?limit=50${search ? (isPhone ? `&phone=${encodeURIComponent(search)}` : `&search=${encodeURIComponent(search)}`) : ""}${segment ? `&segment=${segment}` : ""}`;
  const list = useApi<{ items: G[]; nextCursor: string | null }>(path, [path]);
  const segs = useApi<{ segments: Seg[] }>("/segments");
  useEffect(() => {
    setExtra([]);
    setCursor(null);
    setQ(search);
  }, [path, search]);
  const items = [...(list.data?.items ?? []), ...extra];
  const next = cursor ?? list.data?.nextCursor ?? null;
  const total = segs.data?.segments.reduce((a, b) => a + b.guests, 0);

  const setParam = (k: string, v: string) => {
    const p = new URLSearchParams(params.toString());
    if (v) p.set(k, v);
    else p.delete(k);
    router.replace(`/app/guests?${p.toString()}`);
  };

  async function more() {
    if (!next) return;
    const r = await api.get<{ items: G[]; nextCursor: string | null }>(`${path}&cursor=${next}`);
    setExtra((e) => [...e, ...r.items]);
    setCursor(r.nextCursor ?? "");
  }

  return (
    <div>
      <PageHeader
        title="Guests"
        description={total !== undefined ? `${total.toLocaleString("en-IN")} members. Phone numbers are masked; owners see full numbers on each profile.` : undefined}
        actions={
          <Button icon={<UserPlus className="size-4" />} onClick={() => setAdding(true)}>
            Add guest
          </Button>
        }
      />
      <div className="mb-4 flex flex-col gap-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setParam("q", q.trim());
          }}
          className="flex gap-2"
          role="search"
        >
          <div className="flex-1">
            <label htmlFor="gs" className="sr-only">
              Search guests
            </label>
            <Input id="gs" icon={<Search className="size-4" />} placeholder="Name, last 4 digits, or full mobile number" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Button variant="secondary">Search</Button>
        </form>
        <div className="flex gap-2 overflow-x-auto pb-1">
          <button onClick={() => setParam("segment", "")} className={cx("rounded-full px-3 py-1.5 text-sm font-medium whitespace-nowrap ring-1 ring-inset", !segment ? "bg-stone-900 text-white ring-stone-900" : "bg-white text-stone-700 ring-stone-200 hover:ring-stone-300")}>
            All {total !== undefined && <span className="ml-1 opacity-70">{total}</span>}
          </button>
          {segs.data?.segments
            .filter((s) => s.guests > 0)
            .map((s) => (
              <button
                key={s.key}
                onClick={() => setParam("segment", s.key)}
                className={cx("flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium whitespace-nowrap ring-1 ring-inset", segment === s.key ? "bg-stone-900 text-white ring-stone-900" : "bg-white text-stone-700 ring-stone-200 hover:ring-stone-300")}
              >
                <span className="size-2 rounded-full" style={{ background: SEGMENT_COLORS[s.key] }} />
                {s.label}
                <span className="opacity-70">{s.guests}</span>
              </button>
            ))}
        </div>
      </div>

      {list.data && items.length === 0 ? (
        <EmptyState icon={<Users className="size-6" />} title={search || segment ? "No guests match" : "No guests yet"} body={search || segment ? "Try a different search or segment." : "Guests appear here when you record a bill with a phone number, or when they scan your table QR."} action={!search && !segment ? <Link href="/app/counter"><Button>Open counter</Button></Link> : undefined} />
      ) : (
        <Card padded={false}>
          <Table>
            <thead>
              <tr>
                <Th>Guest</Th>
                <Th>Segment</Th>
                <Th align="right">Visits</Th>
                <Th align="right">Spend</Th>
                <Th align="right" className="hidden md:table-cell">Avg bill</Th>
                <Th className="hidden sm:table-cell">Last visit</Th>
                <Th className="hidden lg:table-cell">Joined via</Th>
              </tr>
            </thead>
            <tbody>
              {!list.data &&
                Array.from({ length: 8 }, (_, i) => (
                  <tr key={i}>
                    <td colSpan={7} className="px-5 py-2">
                      <Skeleton className="h-8" />
                    </td>
                  </tr>
                ))}
              {items.map((g) => (
                <tr key={g.id} className="cursor-pointer hover:bg-stone-50" onClick={() => router.push(`/app/guests/${g.id}`)}>
                  <Td>
                    <div className="flex items-center gap-3">
                      <Avatar name={g.name} />
                      <div className="min-w-0">
                        <Link href={`/app/guests/${g.id}`} className="block truncate font-medium text-stone-900 hover:text-brand-700" onClick={(e) => e.stopPropagation()}>
                          {g.name ?? "Unnamed guest"}
                        </Link>
                        <div className="font-mono text-xs text-stone-500">{g.phone}</div>
                      </div>
                    </div>
                  </Td>
                  <Td>
                    <SegmentBadge segment={g.segment} />
                  </Td>
                  <Td align="right">{g.visitCount}</Td>
                  <Td align="right">{rupees(g.totalSpendPaise)}</Td>
                  <Td align="right" className="hidden md:table-cell">
                    {rupees(g.averageOrderPaise)}
                  </Td>
                  <Td className="hidden text-stone-600 sm:table-cell">{timeAgo(g.lastVisitAt)}</Td>
                  <Td className="hidden lg:table-cell">
                    <Badge>{SOURCE[g.source] ?? g.source}</Badge>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          {next && (
            <div className="border-t border-stone-100 p-3 text-center">
              <Button variant="ghost" onClick={more}>
                Load more
              </Button>
            </div>
          )}
        </Card>
      )}
      {adding && <AddGuest open={adding} onClose={() => setAdding(false)} />}
    </div>
  );
}

export default function Guests() {
  return (
    <Suspense>
      <GuestsInner />
    </Suspense>
  );
}
