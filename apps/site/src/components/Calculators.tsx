"use client";
import { getTemplate, PROGRAM_TEMPLATES, simulate } from "@wapsi/loyalty-engine";
import { aggregatorTrueCost, campaignRoiScenario, totalMonthlyCost } from "@wapsi/messaging/calculators";
import { Card, Field, Input, Notice, Select } from "@wapsi/ui";
import { useMemo, useState } from "react";

const rs = (paise: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(paise / 100);
const n = (s: string) => (s === "" || Number.isNaN(Number(s)) ? 0 : Number(s));

import type { Rates } from "@/lib/data";
export type { Rates };

function RateInputs({ rates, mk, ut, setMk, setUt }: { rates: Rates; mk: string; ut: string; setMk: (s: string) => void; setUt: (s: string) => void }) {
  return (
    <>
      <Field label="Meta rate per marketing message (₹)" htmlFor="mk">
        <Input id="mk" inputMode="decimal" value={mk} onChange={(e) => setMk(e.target.value)} />
      </Field>
      <Field label="Meta rate per utility message (₹)" htmlFor="ut">
        <Input id="ut" inputMode="decimal" value={ut} onChange={(e) => setUt(e.target.value)} />
      </Field>
      {rates.source ? <p className="text-xs text-stone-500 sm:col-span-2">Pre-filled from our rate table: {rates.source}</p> : <div className="sm:col-span-2"><Notice tone="warn">We couldn't load current rates. Enter Meta's current India rates to calculate.</Notice></div>}
    </>
  );
}

export function TotalCostCalculator({ rates, plans }: { rates: Rates; plans: { code: string; name: string; monthly_paise: number }[] }) {
  const [plan, setPlan] = useState(plans[1]?.code ?? plans[0]?.code ?? "");
  const [outlets, setOutlets] = useState("1");
  const [mkt, setMkt] = useState("4000");
  const [util, setUtil] = useState("2000");
  const [mk, setMk] = useState(rates.marketingMicro ? String(rates.marketingMicro / 1e6) : "");
  const [ut, setUt] = useState(rates.utilityMicro ? String(rates.utilityMicro / 1e6) : "");
  const p = plans.find((x) => x.code === plan);
  const c = useMemo(
    () => totalMonthlyCost({ outlets: n(outlets), planMonthlyPaisePerOutlet: p?.monthly_paise ?? 0, marketingMessagesPerMonth: n(mkt), utilityMessagesPerMonth: n(util), marketingRateMicro: Math.round(n(mk) * 1e6), utilityRateMicro: Math.round(n(ut) * 1e6), taxBps: rates.taxBps }),
    [outlets, p, mkt, util, mk, ut, rates.taxBps],
  );
  return (
    <Card title="Your total monthly cost">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Plan" htmlFor="pl">
          <Select id="pl" value={plan} onChange={(e) => setPlan(e.target.value)}>
            {plans.map((x) => (
              <option key={x.code} value={x.code}>
                {x.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Outlets" htmlFor="ou">
          <Input id="ou" inputMode="numeric" value={outlets} onChange={(e) => setOutlets(e.target.value)} />
        </Field>
        <Field label="Marketing messages per month" hint="Offers, win-backs, festival greetings" htmlFor="mm">
          <Input id="mm" inputMode="numeric" value={mkt} onChange={(e) => setMkt(e.target.value)} />
        </Field>
        <Field label="Utility messages per month" hint="Points updates, receipts" htmlFor="um">
          <Input id="um" inputMode="numeric" value={util} onChange={(e) => setUtil(e.target.value)} />
        </Field>
        <RateInputs rates={rates} mk={mk} ut={ut} setMk={setMk} setUt={setUt} />
      </div>
      <dl className="mt-5 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4" aria-live="polite">
        <div><dt className="text-stone-600">Subscription</dt><dd className="text-xl font-semibold">{rs(c.subscriptionPaise)}</dd></div>
        <div><dt className="text-stone-600">Messages (to Meta)</dt><dd className="text-xl font-semibold">{rs(c.messagesPaise)}</dd></div>
        <div><dt className="text-stone-600">GST (18%)</dt><dd className="text-xl font-semibold">{rs(c.taxPaise)}</dd></div>
        <div><dt className="text-stone-600">Total per month</dt><dd className="text-2xl font-bold">{rs(c.totalPaise)}</dd></div>
      </dl>
      <p className="mt-3 text-sm text-stone-700">Messages are {(c.messageShareBps / 100).toFixed(0)}% of your total. That's normal, and it's why we show it.</p>
    </Card>
  );
}

export function WhatsAppCostTool({ rates }: { rates: Rates }) {
  const [aud, setAud] = useState("500");
  const [perMonth, setPerMonth] = useState("4");
  const [bill, setBill] = useState("600");
  const [lift, setLift] = useState("3");
  const [mk, setMk] = useState(rates.marketingMicro ? String(rates.marketingMicro / 1e6) : "");
  const [ut, setUt] = useState(rates.utilityMicro ? String(rates.utilityMicro / 1e6) : "");
  const sends = n(aud) * n(perMonth);
  const r = campaignRoiScenario({ audience: sends, rateMicro: Math.round(n(mk) * 1e6), taxBps: rates.taxBps, assumedLiftBps: Math.round(n(lift) * 100), averageBillPaise: Math.round(n(bill) * 100) });
  return (
    <Card>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Guests you message" htmlFor="a"><Input id="a" inputMode="numeric" value={aud} onChange={(e) => setAud(e.target.value)} /></Field>
        <Field label="Offers per guest per month" htmlFor="pm"><Input id="pm" inputMode="numeric" value={perMonth} onChange={(e) => setPerMonth(e.target.value)} /></Field>
        <Field label="Average bill (₹)" htmlFor="b"><Input id="b" inputMode="numeric" value={bill} onChange={(e) => setBill(e.target.value)} /></Field>
        <Field label="Your guess: extra visits caused per 100 messages" hint="An assumption. Our product measures this for real with a test group." htmlFor="l"><Input id="l" inputMode="decimal" value={lift} onChange={(e) => setLift(e.target.value)} /></Field>
        <RateInputs rates={rates} mk={mk} ut={ut} setMk={setMk} setUt={setUt} />
      </div>
      <div className="mt-5 grid gap-3 text-sm sm:grid-cols-3" aria-live="polite">
        <div><div className="text-stone-600">{sends.toLocaleString("en-IN")} messages cost (incl. GST)</div><div className="text-2xl font-bold">{rs(r.costPaise)}</div></div>
        <div><div className="text-stone-600">Extra revenue if your guess is right</div><div className="text-2xl font-bold">{rs(r.extraRevenuePaise)}</div></div>
        <div><div className="text-stone-600">Break-even</div><div className="text-2xl font-bold">{r.breakEvenLiftBps === null ? "—" : `${(r.breakEvenLiftBps / 100).toFixed(2)} visits / 100 msgs`}</div></div>
      </div>
    </Card>
  );
}

export function AggregatorTool() {
  const [order, setOrder] = useState("500");
  const [comm, setComm] = useState("25");
  const [fees, setFees] = useState("15");
  const [disc, setDisc] = useState("10");
  const [orders, setOrders] = useState("600");
  const r = aggregatorTrueCost({ orderValuePaise: Math.round(n(order) * 100), commissionBps: Math.round(n(comm) * 100), fixedFeesPaise: Math.round(n(fees) * 100), restaurantFundedDiscountBps: Math.round(n(disc) * 100), taxOnFeesBps: 1800, ordersPerMonth: n(orders) });
  return (
    <Card>
      <p className="mb-4 text-sm text-stone-700">Enter the numbers from your own payout statement. Every platform and contract is different; we don't assume any.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Average order value (₹)" htmlFor="ov"><Input id="ov" inputMode="numeric" value={order} onChange={(e) => setOrder(e.target.value)} /></Field>
        <Field label="Commission (%)" htmlFor="cm"><Input id="cm" inputMode="decimal" value={comm} onChange={(e) => setComm(e.target.value)} /></Field>
        <Field label="Fixed fees per order (₹)" hint="Platform, payment, packaging recovery…" htmlFor="ff"><Input id="ff" inputMode="numeric" value={fees} onChange={(e) => setFees(e.target.value)} /></Field>
        <Field label="Discounts you fund (%)" htmlFor="dc"><Input id="dc" inputMode="decimal" value={disc} onChange={(e) => setDisc(e.target.value)} /></Field>
        <Field label="Orders per month" htmlFor="om"><Input id="om" inputMode="numeric" value={orders} onChange={(e) => setOrders(e.target.value)} /></Field>
      </div>
      <div className="mt-5 grid gap-3 text-sm sm:grid-cols-3" aria-live="polite">
        <div><div className="text-stone-600">You lose per order</div><div className="text-2xl font-bold">{rs(r.deductionsPerOrderPaise)} ({(r.effectiveDeductionBps / 100).toFixed(1)}%)</div></div>
        <div><div className="text-stone-600">You keep per order</div><div className="text-2xl font-bold">{rs(r.netPerOrderPaise)}</div></div>
        <div><div className="text-stone-600">Lost per month</div><div className="text-2xl font-bold">{rs(r.monthlyDeductionsPaise)}</div></div>
      </div>
      <p className="mt-3 text-xs text-stone-600">Includes 18% GST on commission and fees. Turning even a few of these guests into direct, repeat guests changes the maths. (Capturing aggregator guests is on our roadmap, not in the product yet.)</p>
    </Card>
  );
}

export function SimulatorTool() {
  const [tid, setTid] = useState(PROGRAM_TEMPLATES[1]!.id);
  const [bill, setBill] = useState("800");
  const [bal, setBal] = useState("0");
  const rules = getTemplate(tid).rules;
  const s = simulate(rules, { billPaise: Math.round(n(bill) * 100), balanceBefore: n(bal), guestName: "Asha", restaurantName: "your café" });
  return (
    <Card>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Program" htmlFor="tp">
          <Select id="tp" value={tid} onChange={(e) => setTid(e.target.value as typeof tid)}>
            {PROGRAM_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
        </Field>
        <Field label="Bill (₹)" htmlFor="sb"><Input id="sb" inputMode="numeric" value={bill} onChange={(e) => setBill(e.target.value)} /></Field>
        <Field label="Balance before" htmlFor="sbal"><Input id="sbal" inputMode="numeric" value={bal} onChange={(e) => setBal(e.target.value)} /></Field>
      </div>
      <div className="mt-5 flex flex-col gap-3" aria-live="polite">
        <p className="text-xl font-semibold">{s.headline}</p>
        <p className="text-sm text-stone-700">Rewards cost about {(s.effectiveRewardRateBps / 100).toFixed(1)}% of what guests spend.</p>
        <div className="rounded-lg bg-[#e7fbe6] p-3 text-sm">{s.whatsappPreview}</div>
      </div>
    </Card>
  );
}
