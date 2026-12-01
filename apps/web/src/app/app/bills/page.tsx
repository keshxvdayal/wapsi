"use client";
import { Badge, Button, Card, EmptyState, Modal, Notice, PageHeader, Select, Skeleton, Table, Tabs, Td, Th, useToast } from "@wapsi/ui";
import { Check, ReceiptText, ShieldAlert, Undo2, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { api, errorMessage, ist, rupees, useApi } from "@/lib/client";
import { can, useSession } from "@/lib/session";

interface Bill {
  id: string;
  outlet_name: string;
  guest_id: string | null;
  guest_name: string | null;
  phone_last4: string | null;
  source: string;
  external_id: string;
  status: "paid" | "refunded" | "cancelled";
  billed_at: string;
  total_paise: number;
  points: number;
  hold_reason: string | null;
  review_status: string | null;
}

const HOLD: Record<string, string> = { possible_duplicate: "Same amount twice within 2 minutes", velocity: "Too many bills in an hour" };
const SRC: Record<string, string> = { counter: "Counter", api: "API", csv: "CSV import", generic: "POS", petpooja: "Petpooja" };

function BillsInner() {
  const session = useSession();
  const toast = useToast();
  const router = useRouter();
  const params = useSearchParams();
  const tab = (params.get("tab") as "all" | "held") ?? "all";
  const [outlet, setOutlet] = useState("");
  const [refund, setRefund] = useState<Bill | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const base = `/bills?limit=50${tab === "held" ? "&held=true" : ""}${outlet ? `&outletId=${outlet}` : ""}`;
  const list = useApi<{ items: Bill[]; heldCount: number }>(base, [tab, outlet]);
  const [more, setMore] = useState<Bill[]>([]);
  const [done, setDone] = useState(false);
  useEffect(() => {
    setMore([]);
    setDone(false);
  }, [base]);
  const rows = [...(list.data?.items ?? []), ...more];
  async function loadMore() {
    const last = rows[rows.length - 1];
    if (!last) return;
    const r = await api.get<{ items: Bill[] }>(`${base}&before=${encodeURIComponent(last.billed_at)}`);
    setMore((m) => [...m, ...r.items]);
    if (r.items.length < 50) setDone(true);
  }
  const manager = can(session.role, "manage") || session.role === "outlet_manager";

  async function review(b: Bill, decision: "release" | "reject") {
    setBusy(b.id);
    try {
      const r = await api.post<{ earned: number }>(`/bills/${b.id}/review`, { decision });
      toast("good", decision === "release" ? `Released: ${r.earned} points credited` : "Rejected: no points credited");
      await list.reload();
    } catch (e) {
      toast("bad", errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function doRefund() {
    if (!refund) return;
    setBusy(refund.id);
    try {
      const r = await api.post<{ reversed: number; shortfall: number }>(`/bills/${refund.id}/refund`, { status: "refunded" });
      toast("good", `Refunded. ${r.reversed} points reversed${r.shortfall ? `, ${r.shortfall} were already used and written off` : ""}.`);
      setRefund(null);
      await list.reload();
    } catch (e) {
      toast("bad", errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <PageHeader title="Bills" description="Every bill from the counter, your POS and imports. Points are credited exactly once per bill." />
      {tab === "all" && (list.data?.heldCount ?? 0) > 0 && (
        <div className="mb-4">
          <Notice tone="warn" title={`${list.data!.heldCount} bill${list.data!.heldCount === 1 ? "" : "s"} on hold`} action={<Button size="sm" variant="secondary" onClick={() => router.replace("/app/bills?tab=held")}>Review</Button>}>
            These looked like duplicates or unusual activity, so points weren&apos;t credited automatically.
          </Notice>
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <Tabs value={tab} onChange={(v) => router.replace(`/app/bills?tab=${v}`)} tabs={[{ value: "all", label: "All bills" }, { value: "held", label: "On hold", count: list.data?.heldCount }]} />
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
        <EmptyState icon={tab === "held" ? <ShieldAlert className="size-6" /> : <ReceiptText className="size-6" />} title={tab === "held" ? "Nothing on hold" : "No bills yet"} body={tab === "held" ? "Suspicious bills (duplicates, unusual bursts) wait here for a manager." : "Record a bill at the counter, connect your POS or import a CSV."} />
      ) : (
        <Card padded={false}>
          <Table>
            <thead>
              <tr>
                <Th>When</Th>
                <Th>Guest</Th>
                <Th className="hidden md:table-cell">Outlet</Th>
                <Th className="hidden lg:table-cell">Source</Th>
                <Th align="right">Amount</Th>
                <Th align="right">Points</Th>
                <Th>Status</Th>
                {manager && <Th align="right"><span className="sr-only">Actions</span></Th>}
              </tr>
            </thead>
            <tbody>
              {!list.data &&
                Array.from({ length: 8 }, (_, i) => (
                  <tr key={i}>
                    <td colSpan={8} className="px-5 py-2">
                      <Skeleton className="h-8" />
                    </td>
                  </tr>
                ))}
              {rows.map((b) => {
                const held = b.hold_reason && !b.review_status;
                return (
                  <tr key={b.id} className="hover:bg-stone-50">
                    <Td className="whitespace-nowrap text-stone-600">{ist(b.billed_at)}</Td>
                    <Td>
                      {b.guest_id ? (
                        <Link href={`/app/guests/${b.guest_id}`} className="font-medium hover:text-brand-700">
                          {b.guest_name ?? `●●${b.phone_last4}`}
                        </Link>
                      ) : (
                        <span className="text-stone-400">Walk-in</span>
                      )}
                      {held && <div className="text-xs text-amber-700">{b.hold_reason!.split(",").map((h) => HOLD[h] ?? h).join("; ")}</div>}
                    </Td>
                    <Td className="hidden md:table-cell">{b.outlet_name}</Td>
                    <Td className="hidden lg:table-cell">
                      <Badge>{SRC[b.source] ?? b.source}</Badge>
                    </Td>
                    <Td align="right">{rupees(b.total_paise)}</Td>
                    <Td align="right" className={b.points < 0 ? "text-red-700" : ""}>
                      {b.guest_id ? (b.points > 0 ? `+${b.points}` : b.points) : "—"}
                    </Td>
                    <Td>
                      {held ? (
                        <Badge tone="warn" dot>
                          On hold
                        </Badge>
                      ) : b.status !== "paid" ? (
                        <Badge tone="neutral">{b.status}</Badge>
                      ) : b.review_status === "rejected" ? (
                        <Badge tone="bad">Rejected</Badge>
                      ) : (
                        <Badge tone="good" dot>
                          Paid
                        </Badge>
                      )}
                    </Td>
                    {manager && (
                      <Td align="right">
                        {held ? (
                          <div className="flex justify-end gap-1.5">
                            <Button size="sm" variant="secondary" icon={<X className="size-3.5" />} loading={busy === b.id} onClick={() => review(b, "reject")}>
                              Reject
                            </Button>
                            <Button size="sm" icon={<Check className="size-3.5" />} loading={busy === b.id} onClick={() => review(b, "release")}>
                              Release
                            </Button>
                          </div>
                        ) : b.status === "paid" ? (
                          <Button size="sm" variant="ghost" icon={<Undo2 className="size-3.5" />} onClick={() => setRefund(b)}>
                            Refund
                          </Button>
                        ) : null}
                      </Td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </Table>
          {list.data && list.data.items.length === 50 && !done && (
            <div className="border-t border-stone-100 p-3 text-center">
              <Button variant="ghost" onClick={loadMore}>
                Load older bills
              </Button>
            </div>
          )}
        </Card>
      )}
      <Modal
        open={Boolean(refund)}
        onClose={() => setRefund(null)}
        title="Refund this bill?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRefund(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={doRefund} loading={busy === refund?.id}>
              Refund {refund ? rupees(refund.total_paise) : ""}
            </Button>
          </>
        }
      >
        <p className="text-sm text-stone-700">Points earned on this bill are taken back. If the guest already used them, the balance won&apos;t go below zero; the difference is written off and logged.</p>
      </Modal>
    </div>
  );
}

export default function Bills() {
  return (
    <Suspense>
      <BillsInner />
    </Suspense>
  );
}
