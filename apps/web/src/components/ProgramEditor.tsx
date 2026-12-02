"use client";
import type { ProgramRules } from "@wapsi/loyalty-engine";
import { simulate, validateRules } from "@wapsi/loyalty-engine";
import { Badge, Button, Card, Field, IconButton, Input, Notice, Select, Switch } from "@wapsi/ui";
import { CalendarClock, Coins, Crown, Gift, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { rupees } from "@/lib/client";
import { PhonePreview } from "./PhonePreview";

function Section({ icon, title, description, children }: { icon: ReactNode; title: string; description: string; children: ReactNode }) {
  return (
    <Card>
      <div className="mb-4 flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600">{icon}</span>
        <div>
          <h2 className="font-semibold">{title}</h2>
          <p className="text-sm text-stone-500">{description}</p>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </Card>
  );
}

const KIND_LABEL: Record<ProgramRules["kind"], string> = { points_on_spend: "Points on spend", points_per_visit: "Points per visit", stamp_card: "Stamp card", cashback: "Cashback wallet" };

/**
 * The no-code rule editor with a live simulator. The same pure engine the API uses runs here,
 * so the preview is exactly what guests will get.
 */
export function ProgramEditor({ rules, onChange, restaurant }: { rules: ProgramRules; onChange: (r: ProgramRules) => void; restaurant: string }) {
  const [bill, setBill] = useState(800);
  const [balance, setBalance] = useState(0);
  const v = useMemo(() => validateRules(rules), [rules]);
  const sim = useMemo(() => (v.ok ? simulate(v.rules, { billPaise: Math.round(bill * 100), balanceBefore: balance, guestName: "Asha", restaurantName: restaurant }) : null), [v, bill, balance, restaurant]);
  const set = (patch: (r: ProgramRules) => void) => {
    const next = structuredClone(rules);
    patch(next);
    onChange(next);
  };
  const num = (s: string) => (s === "" ? 0 : Math.max(0, Math.round(Number(s.replace(/[^\d.]/g, "")) || 0)));
  const kind = rules.kind;
  const unit = kind === "stamp_card" ? "stamps" : kind === "cashback" ? "paise" : "points";

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
      <div className="flex flex-col gap-4">
        <Section icon={<Coins className="size-5" />} title="How guests earn" description={`${KIND_LABEL[kind]}. Taxes, delivery and discounted items don't count towards earning.`}>
          {kind === "points_on_spend" && (
            <>
              <Field label="Points earned" htmlFor="pts">
                <Input id="pts" inputMode="numeric" value={rules.earn.points ?? 0} onChange={(e) => set((r) => (r.earn.points = num(e.target.value)))} suffix="pts" />
              </Field>
              <Field label="For every" htmlFor="blk">
                <Input id="blk" inputMode="numeric" value={(rules.earn.blockPaise ?? 10000) / 100} onChange={(e) => set((r) => (r.earn.blockPaise = Math.max(100, num(e.target.value) * 100)))} suffix="₹ spent" />
              </Field>
            </>
          )}
          {kind === "points_per_visit" && (
            <Field label="Points per visit" htmlFor="ppv">
              <Input id="ppv" inputMode="numeric" value={rules.earn.pointsPerVisit ?? 0} onChange={(e) => set((r) => (r.earn.pointsPerVisit = num(e.target.value)))} suffix="pts" />
            </Field>
          )}
          {kind === "cashback" && (
            <Field label="Cashback" htmlFor="cb">
              <Input id="cb" inputMode="decimal" value={(rules.earn.cashbackBps ?? 0) / 100} onChange={(e) => set((r) => (r.earn.cashbackBps = Math.round(Number(e.target.value || 0) * 100)))} suffix="%" />
            </Field>
          )}
          {kind === "stamp_card" && (
            <Field label="Stamps per visit" htmlFor="spv">
              <Input id="spv" inputMode="numeric" value={rules.earn.stampsPerVisit ?? 1} onChange={(e) => set((r) => (r.earn.stampsPerVisit = Math.max(1, num(e.target.value))))} />
            </Field>
          )}
          <Field label="Minimum bill to earn" hint="Before tax" htmlFor="min">
            <Input id="min" inputMode="numeric" value={rules.earn.minBillPaise / 100} onChange={(e) => set((r) => (r.earn.minBillPaise = num(e.target.value) * 100))} suffix="₹" />
          </Field>
        </Section>

        <Section icon={<Gift className="size-5" />} title="Rewards" description="What points are worth and how guests use them at the counter.">
          {kind === "stamp_card" && rules.redemption.stampReward ? (
            <>
              <Field label="Visits to earn the reward" htmlFor="sr">
                <Input id="sr" inputMode="numeric" value={rules.redemption.stampReward.stampsRequired} onChange={(e) => set((r) => (r.redemption.stampReward!.stampsRequired = Math.max(2, num(e.target.value))))} />
              </Field>
              <Field label="Reward" htmlFor="rn">
                <Input id="rn" value={rules.redemption.stampReward.rewardName} onChange={(e) => set((r) => (r.redemption.stampReward!.rewardName = e.target.value))} />
              </Field>
              <Field label="Reward's cost to you" htmlFor="rv">
                <Input id="rv" inputMode="numeric" value={rules.redemption.stampReward.rewardValuePaise / 100} onChange={(e) => set((r) => (r.redemption.stampReward!.rewardValuePaise = num(e.target.value) * 100))} suffix="₹" />
              </Field>
            </>
          ) : (
            <>
              {kind !== "cashback" && (
                <Field label="Value of 1 point" htmlFor="uv">
                  <Input id="uv" inputMode="decimal" value={rules.redemption.unitValuePaise / 100} onChange={(e) => set((r) => (r.redemption.unitValuePaise = Math.max(1, Math.round(Number(e.target.value || 0) * 100))))} suffix="₹" />
                </Field>
              )}
              <Field label={kind === "cashback" ? "Minimum wallet use" : "Points needed to redeem"} htmlFor="mu">
                <Input id="mu" inputMode="numeric" value={kind === "cashback" ? rules.redemption.minUnits / 100 : rules.redemption.minUnits} onChange={(e) => set((r) => (r.redemption.minUnits = kind === "cashback" ? num(e.target.value) * 100 : num(e.target.value)))} suffix={kind === "cashback" ? "₹" : "pts"} />
              </Field>
              <Field label="Rewards can cover up to" hint="Share of a single bill" htmlFor="cap">
                <Input id="cap" inputMode="numeric" value={rules.redemption.maxBillPercentBps / 100} onChange={(e) => set((r) => (r.redemption.maxBillPercentBps = Math.min(10000, Math.max(1, num(e.target.value) * 100))))} suffix="%" />
              </Field>
            </>
          )}
          <div className="sm:col-span-2">
            <Switch checked={rules.redemption.otpRequired} onChange={(val) => set((r) => (r.redemption.otpRequired = val))} label="Ask for a WhatsApp code before using rewards" description="Recommended. Stops staff or others from using a guest's points." />
          </div>
        </Section>

        <Section icon={<CalendarClock className="size-5" />} title="Bonuses and expiry" description={`Bonuses are in ${unit === "paise" ? "paise" : unit}.`}>
          <Field label="Joining bonus" htmlFor="su">
            <Input id="su" inputMode="numeric" value={rules.bonuses.signup} onChange={(e) => set((r) => (r.bonuses.signup = num(e.target.value)))} />
          </Field>
          <Field label="First visit bonus" htmlFor="fv">
            <Input id="fv" inputMode="numeric" value={rules.bonuses.firstVisit} onChange={(e) => set((r) => (r.bonuses.firstVisit = num(e.target.value)))} />
          </Field>
          <Field label="Birthday bonus" htmlFor="bd">
            <Input id="bd" inputMode="numeric" value={rules.bonuses.birthday} onChange={(e) => set((r) => (r.bonuses.birthday = num(e.target.value)))} />
          </Field>
          <Field label="Complete-profile bonus" hint="Name, birthday and anniversary" htmlFor="pc">
            <Input id="pc" inputMode="numeric" value={rules.bonuses.profileCompletion} onChange={(e) => set((r) => (r.bonuses.profileCompletion = num(e.target.value)))} />
          </Field>
          <Field label="Rewards expire" htmlFor="ex" className="sm:col-span-2">
            <Select
              id="ex"
              value={rules.expiry.mode === "none" ? "none" : `${rules.expiry.mode}:${rules.expiry.days ?? 0}`}
              onChange={(e) =>
                set((r) => {
                  const [mode, days] = e.target.value.split(":");
                  r.expiry = mode === "none" ? { mode: "none" } : { mode: mode as "fixed_days" | "rolling_days", days: Number(days) };
                })
              }
            >
              <option value="none">Never</option>
              <option value="fixed_days:90">90 days after earning</option>
              <option value="fixed_days:180">6 months after earning</option>
              <option value="fixed_days:365">1 year after earning</option>
              <option value="rolling_days:90">After 90 days without a visit</option>
              <option value="rolling_days:180">After 6 months without a visit</option>
            </Select>
          </Field>
        </Section>

        {kind !== "stamp_card" && (
          <Section icon={<Crown className="size-5" />} title="Tiers" description="Frequent guests earn faster. Based on the last 12 months.">
            <div className="flex flex-col gap-3 sm:col-span-2">
              {rules.tiers.length === 0 && <p className="text-sm text-stone-500">No tiers. Everyone earns at the same rate.</p>}
              {rules.tiers.map((t, i) => (
                <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
                  <Field label="Tier name" htmlFor={`tn-${i}`}>
                    <Input id={`tn-${i}`} value={t.name} onChange={(e) => set((r) => (r.tiers[i]!.name = e.target.value))} />
                  </Field>
                  <Field label="After visits" htmlFor={`tv-${i}`}>
                    <Input id={`tv-${i}`} inputMode="numeric" value={t.thresholdVisits ?? ""} onChange={(e) => set((r) => (r.tiers[i]!.thresholdVisits = num(e.target.value)))} />
                  </Field>
                  <Field label="Earns" htmlFor={`tm-${i}`}>
                    <Input id={`tm-${i}`} inputMode="decimal" value={t.multiplierBps / 10000} onChange={(e) => set((r) => (r.tiers[i]!.multiplierBps = Math.min(50000, Math.max(10000, Math.round(Number(e.target.value || 1) * 10000)))))} suffix="×" />
                  </Field>
                  <IconButton label="Remove tier" onClick={() => set((r) => r.tiers.splice(i, 1))}>
                    <Trash2 className="size-4" />
                  </IconButton>
                </div>
              ))}
              {rules.tiers.length < 3 && (
                <div>
                  <Button variant="secondary" size="sm" icon={<Plus className="size-3.5" />} onClick={() => set((r) => r.tiers.push({ name: r.tiers.length ? "Platinum" : "Gold", thresholdVisits: r.tiers.length ? 25 : 12, multiplierBps: r.tiers.length ? 20000 : 15000 }))}>
                    Add tier
                  </Button>
                </div>
              )}
            </div>
          </Section>
        )}

        <Section icon={<ShieldCheck className="size-5" />} title="Safety and cost" description="Guards against misuse and surprise costs.">
          <Field label="Hold bills for review after" hint="Bills per guest per hour" htmlFor="vel">
            <Input id="vel" inputMode="numeric" value={rules.fraud.maxBillsPerHour} onChange={(e) => set((r) => (r.fraud.maxBillsPerHour = Math.max(1, num(e.target.value))))} />
          </Field>
          <Field label="Warn me if rewards cost more than" hint="Share of revenue" htmlFor="cw">
            <Input id="cw" inputMode="numeric" value={rules.costWarningBps / 100} onChange={(e) => set((r) => (r.costWarningBps = Math.min(10000, num(e.target.value) * 100)))} suffix="%" />
          </Field>
        </Section>

        {!v.ok && (
          <Notice tone="bad" title="Fix these before publishing">
            <ul className="list-disc pl-4">
              {v.issues.map((i) => (
                <li key={i.path}>{i.message}</li>
              ))}
            </ul>
          </Notice>
        )}
      </div>

      <aside className="flex flex-col gap-4 xl:sticky xl:top-24 xl:self-start">
        <Card title="Try it">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Bill" htmlFor="simbill">
              <Input id="simbill" inputMode="numeric" value={bill} onChange={(e) => setBill(num(e.target.value))} suffix="₹" />
            </Field>
            <Field label="Balance before" htmlFor="simbal">
              <Input id="simbal" inputMode="numeric" value={balance} onChange={(e) => setBalance(num(e.target.value))} />
            </Field>
          </div>
          {sim && (
            <div className="mt-4" aria-live="polite">
              <p className="text-base font-semibold text-stone-900">{sim.headline}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Badge tone={sim.costWarning ? "bad" : "good"} dot>
                  Rewards cost ~{(sim.effectiveRewardRateBps / 100).toFixed(1)}% of spend
                </Badge>
                {sim.costWarning && <Badge tone="warn">Above your limit</Badge>}
              </div>
            </div>
          )}
        </Card>
        {sim && (
          <>
            <div className="rounded-2xl bg-linear-to-br from-brand-700 to-cocoa-900 p-5 text-white shadow-lg">
              <div className="text-xs tracking-wide text-white/70 uppercase">{restaurant || "Your restaurant"} rewards</div>
              <div className="mt-3 text-3xl font-semibold tabular-nums">{sim.walletPreview.balanceLabel}</div>
              <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/20">
                <div className="h-full rounded-full bg-saffron-400" style={{ width: `${sim.walletPreview.progressPct}%` }} />
              </div>
              <div className="mt-2 text-sm text-white/80">
                Next: {sim.walletPreview.nextRewardLabel} {sim.rewardValuePaise ? `(${rupees(sim.rewardValuePaise)})` : ""}
              </div>
            </div>
            <PhonePreview sender={restaurant || "Your restaurant"} body={sim.whatsappPreview} />
            <p className="text-center text-xs text-stone-500">Previews. Final wording comes from your approved template.</p>
          </>
        )}
      </aside>
    </div>
  );
}
