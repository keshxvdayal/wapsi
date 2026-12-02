"use client";
import { newIdempotencyKey } from "@wapsi/sdk";
import { Avatar, Badge, Button, Checkbox, cx, Field, Input, Modal, Notice, useToast } from "@wapsi/ui";
import { ArrowLeft, CheckCircle2, CloudOff, Crown, Gift, Maximize2, Phone, Printer, QrCode, ReceiptIndianRupee, RotateCcw, Sparkles, TicketPercent } from "lucide-react";
import { QrImage } from "@/components/QrImage";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, errorMessage, LocaleToggle, rupees, timeAgo, useLocale } from "@/lib/client";

interface Lookup {
  found: boolean;
  guest?: { id: string; name: string | null; visitCount: number };
  balance?: number;
  unit?: "points" | "stamps" | "paise" | null;
  consents?: { whatsappMarketing: boolean; whatsappTransactional: boolean };
  membership?: { name: string; endsAt: string; discountBps: number; multiplierBps: number; perks: string } | null;
  rewards?: { id: string; name: string; emoji: string; cost_units: number; value_paise: number }[];
}
interface Plan { id: string; name: string; price_paise: number; duration_days: number; discount_bps: number; points_multiplier_bps: number; active: boolean }
interface BillResult { guestId: string | null; earned: number; bonus: number; balance: number | null; held: string | null; replayed: boolean }
interface Queued { key: string; body: Record<string, unknown>; at: number }
interface Recent { at: number; name: string; amount: number; earned: number }

// Offline queue: only unsent bills, kept at most 24h, cleared as soon as they sync (see README security notes).
const QKEY = "wapsi.counter.queue";
const readQueue = (): Queued[] => {
  try {
    return (JSON.parse(localStorage.getItem(QKEY) ?? "[]") as Queued[]).filter((q) => Date.now() - q.at < 86_400_000).slice(0, 200);
  } catch {
    return [];
  }
};
const writeQueue = (q: Queued[]) => localStorage.setItem(QKEY, JSON.stringify(q));
const QUICK = [200, 500, 800, 1000, 1500];

/**
 * The counter screen. `embedded` renders it inside the dashboard shell (owners/managers, /app/counter);
 * otherwise it is the full-screen till view for cashier tablets (/counter).
 */
export function CounterScreen({ embedded = false }: { embedded?: boolean }) {
  const { t } = useLocale();
  const router = useRouter();
  const toast = useToast();
  const [me, setMe] = useState<{ role: string; restaurant: string } | null>(null);
  const [outlets, setOutlets] = useState<{ id: string; name: string }[]>([]);
  const [outletId, setOutletId] = useState("");
  const [phone, setPhone] = useState("");
  const [amount, setAmount] = useState("");
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(true);
  const [marketing, setMarketing] = useState(true);
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [result, setResult] = useState<(BillResult & { name: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [queue, setQueue] = useState<Queued[]>([]);
  const [online, setOnline] = useState(true);
  const [recent, setRecent] = useState<Recent[]>([]);
  const key = useRef(newIdempotencyKey()); // one key per bill: double taps and retries can't double-credit
  const phoneRef = useRef<HTMLInputElement>(null);
  const [redeemOpen, setRedeemOpen] = useState(false);
  const [redeemUnits, setRedeemUnits] = useState("");
  const [redemption, setRedemption] = useState<{ id: string; devOtp?: string | null } | null>(null);
  const [otp, setOtp] = useState("");
  const [rewardItemId, setRewardItemId] = useState<string | null>(null);
  const [offerCode, setOfferCode] = useState("");
  const [offer, setOffer] = useState<{ code: string; title: string; discountPaise: number; freeItem: string | null } | null>(null);
  const [offerBusy, setOfferBusy] = useState(false);
  const [sellOpen, setSellOpen] = useState(false);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [planId, setPlanId] = useState("");
  const [payBy, setPayBy] = useState<"upi" | "cash" | "card">("upi");
  // Scan-to-collect: a one-time QR for this bill that the guest scans with their phone.
  // DEMO: the QR is static (reusable, never expires). Each scan adds a stamp for that guest.
  const [scan, setScan] = useState<{ nonce: string; url: string; expiresAt: string | null; amount: number | null } | null>(null);
  const [scanDone, setScanDone] = useState<{ guestName: string | null; earned: number; unit: string | null } | null>(null);
  const [scanBusy, setScanBusy] = useState(false);

  async function startScan() {
    const paise = Math.round(Number(amount) * 100) || null;
    setScanBusy(true);
    setError(null);
    try {
      const c = await api.post<{ nonce: string; url: string; expiresAt: string | null }>("/counter/claims", { outletId, static: true, ...(paise ? { totalPaise: paise } : {}) });
      setScanDone(null);
      setScan({ ...c, amount: paise });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setScanBusy(false);
    }
  }

  useEffect(() => {
    if (!scan || scanDone || !scan.expiresAt) return; // static QR: nothing to poll
    const expiresAt = scan.expiresAt;
    const id = setInterval(async () => {
      if (Date.now() > Date.parse(expiresAt)) return clearInterval(id);
      try {
        const st = await api.get<{ claimed: boolean; guestName?: string | null; earned?: number; unit?: string | null }>(`/counter/claims/${scan.nonce}?outletId=${outletId}`);
        if (st.claimed) {
          const who = st.guestName ?? "Guest";
          setScanDone({ guestName: who, earned: st.earned ?? 0, unit: st.unit ?? null });
          setRecent((x) => [{ at: Date.now(), name: who, amount: scan.amount ?? 0, earned: st.earned ?? 0 }, ...x].slice(0, 8));
        }
      } catch {
        /* keep polling; the guest may still be typing */
      }
    }, 2000);
    return () => clearInterval(id);
  }, [scan, scanDone, outletId]);

  function closeScan() {
    const finished = Boolean(scanDone);
    setScan(null);
    setScanDone(null);
    if (finished) reset();
  }

  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
    api.get<{ tenantId: string | null; outletId: string | null; role: string }>("/me").then(
      async (m) => {
        if (!m.tenantId) return router.replace("/login");
        const o = await api.get<{ org: { name: string }; outlets: { id: string; name: string }[] }>("/org");
        const allowed = m.outletId ? o.outlets.filter((x) => x.id === m.outletId) : o.outlets;
        setMe({ role: m.role, restaurant: o.org.name });
        setOutlets(allowed);
        const saved = localStorage.getItem("wapsi.counter.outlet");
        setOutletId(allowed.find((x) => x.id === saved)?.id ?? allowed[0]?.id ?? "");
      },
      () => router.replace("/login"),
    );
    setQueue(readQueue());
    setOnline(navigator.onLine);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, [router]);

  const flush = useCallback(async () => {
    const left: Queued[] = [];
    for (const item of readQueue()) {
      try {
        await api.post("/bills", item.body, { "Idempotency-Key": item.key });
      } catch (e) {
        if (!(e instanceof ApiError)) left.push(item);
      }
    }
    writeQueue(left);
    setQueue(left);
  }, []);
  useEffect(() => {
    if (online && queue.length) void flush();
  }, [online, queue.length, flush]);

  const digits = phone.replace(/\D/g, "");
  useEffect(() => {
    setLookup(null);
    if (digits.length < 10 || !outletId) return;
    const id = setTimeout(() => {
      api.get<Lookup>(`/guests/lookup?phone=${encodeURIComponent(digits)}&outletId=${outletId}`).then(
        (l) => {
          setLookup(l);
          if (l.found && l.consents) {
            setConsent(l.consents.whatsappTransactional);
            setMarketing(l.consents.whatsappMarketing);
          }
        },
        () => {},
      );
    }, 120);
    return () => clearTimeout(id);
  }, [digits, outletId]);

  function reset() {
    setPhone("");
    setAmount("");
    setName("");
    setMarketing(true);
    setConsent(true);
    setLookup(null);
    setResult(null);
    setError(null);
    setRewardItemId(null);
    setOfferCode("");
    setOffer(null);
    key.current = newIdempotencyKey();
    setTimeout(() => phoneRef.current?.focus(), 0);
  }

  async function record(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const paise = Math.round(Number(amount) * 100);
    if (!paise) return setError("Enter the bill amount");
    if (digits && digits.length < 10) return setError("Enter all 10 digits of the mobile number");
    const body: Record<string, unknown> = { outletId, totalPaise: paise, ...(digits ? { phone: digits } : {}), ...(name ? { name } : {}) };
    if (digits && (!lookup?.found || !lookup.consents?.whatsappTransactional)) body.consent = { whatsappTransactional: consent, whatsappMarketing: consent && marketing };
    setBusy(true);
    try {
      const r = await api.post<BillResult>("/bills", body, { "Idempotency-Key": key.current });
      const who = lookup?.guest?.name ?? (name || (digits ? `●●${digits.slice(-4)}` : "Walk-in"));
      setResult({ ...r, name: who });
      setRecent((x) => [{ at: Date.now(), name: who, amount: paise, earned: r.earned + r.bonus }, ...x].slice(0, 8));
      key.current = newIdempotencyKey();
    } catch (err) {
      if (err instanceof ApiError) setError(err.message);
      else {
        const q = [...readQueue(), { key: key.current, body, at: Date.now() }];
        writeQueue(q);
        setQueue(q);
        toast("info", "Offline: bill saved on this device and will send automatically.");
        reset();
      }
    } finally {
      setBusy(false);
    }
  }

  async function startRedeem() {
    if (!lookup?.guest) return;
    setError(null);
    try {
      const units = rewardItemId || lookup.unit === "stamps" ? 0 : lookup.unit === "paise" ? Math.round(Number(redeemUnits) * 100) : Number(redeemUnits);
      const r = await api.post<{ redemptionId: string; otpRequired: boolean; devOtp?: string | null; balance: number }>("/redemptions", { guestId: lookup.guest.id, outletId, billTotalPaise: Math.round(Number(amount || 0) * 100), units, ...(rewardItemId ? { rewardItemId } : {}) });
      if (!r.otpRequired) {
        setLookup({ ...lookup, balance: r.balance });
        setRedeemOpen(false);
        toast("good", "Reward applied");
        return;
      }
      setRedemption({ id: r.redemptionId, devOtp: r.devOtp });
    } catch (e) {
      toast("bad", errorMessage(e));
    }
  }

  async function confirmRedeem() {
    if (!redemption || !lookup) return;
    try {
      const r = await api.post<{ balance: number; valuePaise: number; rewardName: string | null }>(`/redemptions/${redemption.id}/confirm`, { otp });
      setLookup({ ...lookup, balance: r.balance });
      setRedemption(null);
      setRedeemOpen(false);
      setOtp("");
      setRedeemUnits("");
      toast("good", `Take ${r.rewardName ?? rupees(r.valuePaise)} off the bill`);
    } catch (e) {
      toast("bad", errorMessage(e));
    }
  }

  async function applyOfferCode() {
    setOfferBusy(true);
    try {
      const r = await api.post<{ code: string; title: string; discountPaise: number; freeItem: string | null }>("/offers/apply", {
        code: offerCode,
        outletId,
        billTotalPaise: Math.round(Number(amount || 0) * 100),
        guestId: lookup?.guest?.id ?? null,
        idempotencyKey: `offer-${key.current}`,
      });
      setOffer(r);
      toast("good", r.freeItem ? `Give a free ${r.freeItem}` : `Take ${rupees(r.discountPaise)} off the bill`);
    } catch (e) {
      toast("bad", errorMessage(e));
    } finally {
      setOfferBusy(false);
    }
  }

  async function openSell() {
    const r = await api.get<{ plans: Plan[] }>("/memberships");
    const on = r.plans.filter((p) => p.active);
    setPlans(on);
    setPlanId(on[0]?.id ?? "");
    setSellOpen(true);
  }

  async function sell() {
    if (!lookup?.guest || !planId) return;
    try {
      const r = await api.post<{ renewed?: boolean }>("/memberships/sell", { planId, guestId: lookup.guest.id, outletId, paymentMethod: payBy, idempotencyKey: `mem-${key.current}-${planId}` });
      const plan = plans.find((p) => p.id === planId)!;
      toast("good", `${r.renewed ? "Renewed" : "Sold"} ${plan.name}. Collect ${rupees(plan.price_paise)} by ${payBy.toUpperCase()}.`);
      setSellOpen(false);
      setLookup(await api.get<Lookup>(`/guests/lookup?phone=${encodeURIComponent(digits)}&outletId=${outletId}`));
    } catch (e) {
      toast("bad", errorMessage(e));
    }
  }

  const fmt = (n: number | null | undefined) => (n == null ? "—" : lookup?.unit === "paise" ? rupees(n) : `${n} ${lookup?.unit ?? "points"}`);
  const isNew = digits.length >= 10 && lookup && !lookup.found;

  const outletPicker =
    outlets.length > 1 ? (
      <select
        aria-label="Outlet"
        value={outletId}
        onChange={(e) => {
          setOutletId(e.target.value);
          localStorage.setItem("wapsi.counter.outlet", e.target.value);
        }}
        className={cx("h-10 rounded-lg px-2 text-sm", embedded ? "bg-white ring-1 ring-stone-200" : "border-0 bg-white/15 text-white [&>option]:text-stone-900")}
      >
        {outlets.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    ) : null;

  return (
    <div className={embedded ? "" : "min-h-dvh bg-stone-100"}>
      {embedded ? (
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="eyebrow mb-1 text-brand-600">Operations</div>
            <h1 className="font-display text-5xl text-stone-950 sm:text-6xl">{t("counter.title")}</h1>
            <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-stone-600">Record a bill so the guest earns their reward. Type their number and the amount, or let them scan the stamp QR themselves.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {outletPicker}
            <Link href="/counter" className="inline-flex h-10 items-center gap-2 rounded-xl px-3 text-sm font-medium text-stone-700 ring-1 ring-stone-200 hover:bg-white">
              <Maximize2 className="size-4" /> Full screen
            </Link>
          </div>
        </div>
      ) : (
        <header className="sticky top-0 z-10 bg-cocoa-800 text-white">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              {me && me.role !== "cashier" ? (
                <Link href="/app" className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-white/10 px-3 text-sm font-medium hover:bg-white/20">
                  <ArrowLeft className="size-4" /> Dashboard
                </Link>
              ) : (
                <span className="flex size-8 items-center justify-center rounded-lg bg-white/15 text-sm font-bold">W</span>
              )}
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">{me?.restaurant.replace(" (DEMO)", "") ?? "…"}</div>
                <div className="text-xs text-white/70">{t("counter.title")}</div>
              </div>
            </div>
            <div className="flex items-center gap-1">
              {outletPicker}
              <div className="[&_button]:text-white [&_button:hover]:bg-white/10">
                <LocaleToggle />
              </div>
            </div>
          </div>
        </header>
      )}
      {(!online || queue.length > 0) && (
        <div className={cx("flex items-center justify-center gap-2 bg-amber-400 px-4 py-1.5 text-sm font-medium text-amber-950", embedded && "mb-4 rounded-xl")}>
          <CloudOff className="size-4" /> {t("counter.offline")} {queue.length > 0 && `(${queue.length} waiting)`}
        </div>
      )}

      <div {...(embedded ? {} : { id: "main", role: "main" })} className={cx("grid gap-4 lg:grid-cols-[1fr_320px]", !embedded && "mx-auto max-w-5xl p-4")}>
        <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-stone-200 sm:p-6">
          {result ? (
            <div className="flex flex-col items-center py-6 text-center" role="status">
              {result.held ? (
                <>
                  <div className="flex size-16 items-center justify-center rounded-full bg-amber-100 text-amber-600">
                    <ReceiptIndianRupee className="size-8" />
                  </div>
                  <h2 className="mt-4 text-xl font-semibold">Bill saved, points on hold</h2>
                  <p className="mt-1 max-w-sm text-stone-600">This looks like a repeat or an unusual burst of bills. A manager will review it. Nothing to do now.</p>
                </>
              ) : (
                <>
                  <div className="flex size-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                    <CheckCircle2 className="size-9" />
                  </div>
                  <h2 className="mt-4 text-xl font-semibold">{result.guestId ? `${result.name} earned ${result.earned + result.bonus}` : "Bill saved"}</h2>
                  {result.guestId && (
                    <p className="mt-1 text-stone-600">
                      {result.bonus > 0 && <Badge tone="brand">+{result.bonus} bonus</Badge>} New balance <strong className="text-stone-900">{fmt(result.balance)}</strong>
                      {result.replayed && " (already recorded)"}
                    </p>
                  )}
                </>
              )}
              <Button size="lg" className="mt-6 min-w-48" icon={<RotateCcw className="size-4" />} onClick={reset} autoFocus>
                Next guest
              </Button>
            </div>
          ) : (
            <form onSubmit={record} className="flex flex-col gap-5">
              <Field label={t("counter.phone")} htmlFor="ph" hint="Leave empty for a walk-in without rewards">
                <Input ref={phoneRef} id="ph" type="tel" inputMode="numeric" autoComplete="off" autoFocus value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98765 43210" icon={<Phone className="size-5" />} className="h-14 text-2xl tracking-wider" />
              </Field>

              {lookup?.found && lookup.guest && (
                <div className="flex items-center gap-4 rounded-xl bg-linear-to-r from-brand-50 to-white p-4 ring-1 ring-brand-100">
                  <Avatar name={lookup.guest.name} size="lg" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-lg font-semibold">{lookup.guest.name ?? "Member"}</span>
                      <Badge tone="good">Member</Badge>
                    </div>
                    <div className="text-sm text-stone-600">
                      {lookup.guest.visitCount} visit{lookup.guest.visitCount === 1 ? "" : "s"} · balance <strong className="text-stone-900">{fmt(lookup.balance)}</strong>
                    </div>
                    {lookup.membership ? (
                      <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-linear-to-r from-amber-400 to-orange-500 px-2.5 py-0.5 text-xs font-semibold text-white shadow-sm">
                        <Crown className="size-3" /> {lookup.membership.name}
                        {lookup.membership.discountBps > 0 && ` · ${lookup.membership.discountBps / 100}% off`}
                      </div>
                    ) : (
                      <button type="button" onClick={openSell} className="mt-1 text-xs font-medium text-brand-700 hover:underline">
                        Sell a membership
                      </button>
                    )}
                  </div>
                  {(lookup.balance ?? 0) > 0 && (
                    <Button variant="subtle" icon={<Gift className="size-4" />} onClick={() => setRedeemOpen(true)} type="button">
                      {t("counter.redeem")}
                    </Button>
                  )}
                </div>
              )}

              {isNew && (
                <div className="flex flex-col gap-4 rounded-xl bg-sky-50 p-4 ring-1 ring-sky-100">
                  <div className="flex items-center gap-2 text-sm font-medium text-sky-900">
                    <Sparkles className="size-4" /> New guest: they&apos;ll get the joining bonus
                  </div>
                  <Field label="Name (optional)" htmlFor="nm">
                    <Input id="nm" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
                  </Field>
                  <div className="flex flex-col gap-2">
                    <Checkbox checked={consent} onChange={setConsent} label={t("counter.consent")} />
                    <div className="pl-8">
                      <Checkbox checked={marketing} disabled={!consent} onChange={setMarketing} label={t("counter.marketing")} />
                    </div>
                  </div>
                </div>
              )}

              <Field label={t("counter.amount")} htmlFor="amt">
                <Input id="amt" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} placeholder="0" icon={<span className="text-xl font-medium text-stone-500">₹</span>} className="h-14 text-2xl" />
              </Field>
              <div className="-mt-2 flex flex-wrap gap-2">
                {QUICK.map((q) => (
                  <button key={q} type="button" onClick={() => setAmount(String(q))} className={cx("rounded-full px-3.5 py-1.5 text-sm font-medium ring-1 ring-inset", amount === String(q) ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-stone-700 ring-stone-200 hover:ring-stone-300")}>
                    ₹{q}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <div className="flex-1">
                  <Input aria-label="Offer code" placeholder="Offer code (optional)" value={offerCode} onChange={(e) => setOfferCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} icon={<TicketPercent className="size-4" />} className="font-mono tracking-widest" />
                </div>
                <Button type="button" variant="secondary" onClick={applyOfferCode} loading={offerBusy} disabled={offerCode.length < 3 || !amount || Boolean(offer)}>
                  Apply
                </Button>
              </div>
              {offer && (
                <Notice tone="good" title={offer.freeItem ? `Free ${offer.freeItem}` : `${rupees(offer.discountPaise)} off`}>
                  {offer.title}. Guest pays {rupees(Math.max(0, Math.round(Number(amount) * 100) - offer.discountPaise))}.
                </Notice>
              )}
              {lookup?.membership?.discountBps && amount ? (
                <Notice title={`Member discount: ${lookup.membership.discountBps / 100}%`}>
                  Take {rupees(Math.floor((Math.round(Number(amount) * 100) * lookup.membership.discountBps) / 10000))} off for their {lookup.membership.name}.
                </Notice>
              ) : null}
              {error && <Notice tone="bad">{error}</Notice>}
              <Button size="lg" loading={busy} disabled={!amount} className="h-14 text-lg">
                {t("counter.record")}
              </Button>
              <Button type="button" variant="secondary" size="lg" loading={scanBusy} onClick={startScan} icon={<QrCode className="size-5" />} className="h-12">
                Show stamp QR
              </Button>
            </form>
          )}
        </div>

        <aside className="flex flex-col gap-4">
          <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-stone-200">
            <h2 className="text-sm font-semibold">This shift</h2>
            {recent.length === 0 ? (
              <p className="mt-2 text-sm text-stone-500">Bills you record appear here.</p>
            ) : (
              <ul className="mt-2 divide-y divide-stone-100">
                {recent.map((r) => (
                  <li key={r.at} className="flex items-center justify-between py-2 text-sm">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{r.name}</span>
                      <span className="text-xs text-stone-500">{timeAgo(new Date(r.at))}</span>
                    </span>
                    <span className="text-right">
                      <span className="block font-medium tabular-nums">{rupees(r.amount)}</span>
                      {r.earned > 0 && <span className="text-xs text-emerald-700">+{r.earned}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="rounded-2xl bg-white p-5 text-sm shadow-sm ring-1 ring-stone-200">
            <h2 className="flex items-center gap-2 font-semibold">
              <QrCode className="size-4 text-brand-600" /> Two ways to give a stamp
            </h2>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-stone-600">
              <li>
                <strong className="text-stone-800">You type it:</strong> enter the guest&apos;s number and bill amount, then tap <em>{t("counter.record")}</em>.
              </li>
              <li>
                <strong className="text-stone-800">They scan it:</strong> tap <em>Show stamp QR</em> (or put the printed QR on the counter). The guest scans with their phone camera and enters their number.
              </li>
            </ol>
            {me && me.role !== "cashier" && (
              <Link href="/app/qr" className="mt-3 inline-flex items-center gap-1.5 font-medium text-brand-700 hover:underline">
                <Printer className="size-4" /> Print the stamp QR
              </Link>
            )}
          </div>
          <div className="rounded-2xl bg-cocoa-900 p-5 text-sm text-white/85">
            <div className="font-semibold text-white">Tip</div>
            Ask every guest: &ldquo;Can I add your number for rewards?&rdquo; It takes 5 seconds and they get a joining bonus today.
          </div>
        </aside>
      </div>

      <Modal open={Boolean(scan)} onClose={closeScan} title={scanDone ? "Collected" : "Ask the guest to scan"} footer={<Button variant={scanDone ? "primary" : "secondary"} onClick={closeScan}>{scanDone ? "Next guest" : "Close"}</Button>}>
        {scan && !scanDone && (
          <div className="flex flex-col items-center gap-3 text-center">
            <QrImage url={scan.url} size={240} label="Scan to collect your reward" />
            <p className="text-sm text-stone-600">
              {scan.amount ? <>Bill of <strong>{rupees(scan.amount)}</strong>. </> : null}The guest scans with their phone camera, enters their number and gets a stamp.
            </p>
            <ol className="w-full list-decimal space-y-1 rounded-xl bg-stone-50 p-3 pl-8 text-left text-xs text-stone-600">
              <li>Guest opens their phone camera and points it at this code.</li>
              <li>They tap the link, enter their mobile number and tap Collect.</li>
              <li>The stamp shows on their card straight away. Check it under Guests.</li>
            </ol>
            <p className="text-xs text-stone-500">This QR never changes: you can print it and leave it on the counter.</p>
          </div>
        )}
        {scanDone && (
          <div className="flex flex-col items-center gap-2 py-4 text-center">
            <CheckCircle2 className="size-12 text-emerald-600" />
            <p className="font-display text-5xl">{scanDone.guestName}</p>
            <p className="text-stone-600">{scanDone.earned > 0
                ? `collected ${scanDone.unit === "paise" ? rupees(scanDone.earned) + " cashback" : `${scanDone.earned} ${scanDone.unit === "stamps" ? (scanDone.earned === 1 ? "stamp" : "stamps") : "points"}`} for this visit.`
                : "scanned. They visited very recently, so it's waiting for your review under Bills."}</p>
          </div>
        )}
      </Modal>

      <Modal
        open={redeemOpen}
        onClose={() => {
          setRedeemOpen(false);
          setRedemption(null);
        }}
        title={redemption ? "Enter the guest's code" : "Use rewards"}
        description={redemption ? "We sent a 6-digit code to the guest's WhatsApp." : `Balance: ${fmt(lookup?.balance)}. Enter the bill amount first; rewards can cover only part of a bill.`}
        footer={
          redemption ? (
            <Button onClick={confirmRedeem} disabled={otp.length !== 6}>
              Confirm
            </Button>
          ) : (
            <Button onClick={startRedeem} disabled={lookup?.unit !== "stamps" && !rewardItemId && !redeemUnits.trim()}>
              {lookup?.unit === "stamps" ? "Use reward" : "Send code to guest"}
            </Button>
          )
        }
      >
        {redemption ? (
          <div className="flex flex-col gap-2">
            <Input aria-label="Code" inputMode="numeric" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))} className="h-14 text-center text-3xl tracking-[0.5em]" autoFocus />
            {redemption.devOtp && <p className="text-center text-xs text-amber-700">Demo mode: the guest&apos;s code is {redemption.devOtp}. Once SMS is live it goes to their phone.</p>}
          </div>
        ) : lookup?.unit === "points" && (lookup.rewards?.length ?? 0) > 0 && !redeemUnits ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium">Choose a reward</p>
            {lookup.rewards!.map((r) => {
              const affordable = (lookup.balance ?? 0) >= r.cost_units;
              return (
                <button
                  key={r.id}
                  type="button"
                  disabled={!affordable}
                  onClick={() => setRewardItemId(r.id === rewardItemId ? null : r.id)}
                  className={cx("flex items-center gap-3 rounded-xl p-3 text-left ring-1 ring-inset disabled:opacity-40", rewardItemId === r.id ? "bg-brand-50 ring-2 ring-brand-600" : "ring-stone-200 hover:ring-stone-300")}
                >
                  <span className="text-2xl">{r.emoji}</span>
                  <span className="flex-1 font-medium">{r.name}</span>
                  <span className="text-sm font-semibold text-brand-700">{r.cost_units} pts</span>
                </button>
              );
            })}
            <button type="button" onClick={() => { setRewardItemId(null); setRedeemUnits(" "); }} className="mt-1 text-left text-sm text-brand-700 hover:underline">
              Or use points as money off instead
            </button>
          </div>
        ) : lookup?.unit !== "stamps" ? (
          <Field label={lookup?.unit === "paise" ? "Amount to use (₹)" : "Points to use"} htmlFor="ru">
            <Input id="ru" inputMode="numeric" value={redeemUnits} onChange={(e) => setRedeemUnits(e.target.value.replace(/[^\d.]/g, ""))} autoFocus />
          </Field>
        ) : (
          <p className="text-sm text-stone-600">The guest has enough stamps for their reward.</p>
        )}
        {!amount && !redemption && (
          <div className="mt-3">
            <Notice tone="warn">Add the bill amount on the counter screen first.</Notice>
          </div>
        )}
      </Modal>
      <Modal
        open={sellOpen}
        onClose={() => setSellOpen(false)}
        title="Sell a membership"
        description={lookup?.guest?.name ? `For ${lookup.guest.name}` : undefined}
        footer={
          <Button onClick={sell} disabled={!planId} icon={<Crown className="size-4" />}>
            Collect {rupees(plans.find((p) => p.id === planId)?.price_paise ?? 0)} and activate
          </Button>
        }
      >
        {plans.length === 0 ? (
          <p className="text-sm text-stone-600">No membership plans on sale yet. The owner can add them under Memberships.</p>
        ) : (
          <div className="flex flex-col gap-3">
            {plans.map((p) => (
              <button key={p.id} type="button" onClick={() => setPlanId(p.id)} className={cx("rounded-xl p-4 text-left ring-1 ring-inset", planId === p.id ? "bg-brand-50 ring-2 ring-brand-600" : "ring-stone-200")}>
                <div className="flex justify-between font-semibold">
                  <span>{p.name}</span>
                  <span>{rupees(p.price_paise)}</span>
                </div>
                <div className="text-sm text-stone-600">
                  {p.duration_days} days{p.discount_bps ? ` · ${p.discount_bps / 100}% off` : ""}
                  {p.points_multiplier_bps > 10000 ? ` · ${p.points_multiplier_bps / 10000}× points` : ""}
                </div>
              </button>
            ))}
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Payment method">
              {(["upi", "cash", "card"] as const).map((m) => (
                <button key={m} type="button" role="radio" aria-checked={payBy === m} onClick={() => setPayBy(m)} className={cx("rounded-lg py-2 text-sm font-semibold uppercase ring-1 ring-inset", payBy === m ? "bg-stone-900 text-white ring-stone-900" : "ring-stone-200")}>
                  {m}
                </button>
              ))}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
