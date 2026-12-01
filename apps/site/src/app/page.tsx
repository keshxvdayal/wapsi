import { ArrowRight, BarChart3, Check, Crown, Download, FlaskConical, Gift, IndianRupee, MessageSquareHeart, MonitorSmartphone, Plug, QrCode, ShieldCheck, Sparkles, TicketPercent, Users } from "lucide-react";
import Link from "next/link";
import { BrowserFrame, PhoneFrame } from "@/components/Frames";
import { APP_URL, getPlans, getRateCards, ratesFrom } from "@/lib/data";

export const revalidate = 300;

const rs = (paise: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(paise / 100);

const FEATURES = [
  { icon: <Gift className="size-5" />, title: "Rewards that fit your place", body: "Points, visits, stamp cards, cashback, tiers and a menu of rewards like a free coffee for 150 points. A simulator shows exactly what guests get before you go live." },
  { icon: <MonitorSmartphone className="size-5" />, title: "A counter screen staff actually use", body: "Phone, amount, done in under 10 seconds. Works offline. Rewards need a WhatsApp code from the guest, so they can't be misused." },
  { icon: <Users className="size-5" />, title: "Know every guest", body: "Champions, regulars, at-risk and lost guests, grouped automatically from real visits. Message any group in one click." },
  { icon: <TicketPercent className="size-5" />, title: "Offers and coupons", body: "Codes like WELCOME20 with minimum bills, per-guest limits and end dates enforced at the counter, and usage tracked automatically." },
  { icon: <Crown className="size-5" />, title: "Paid memberships", body: "Sell a ₹499 monthly club at the counter: members get a discount and earn faster, and you get paid up front." },
  { icon: <MessageSquareHeart className="size-5" />, title: "Feedback and reviews", body: "Table QR feedback, instant alerts for unhappy guests, and your Google review link offered to every guest, not just the happy ones." },
  { icon: <Sparkles className="size-5" />, title: "An assistant that shows its working", body: "Suggestions from your numbers, each with cost, expected return and why. Nothing is sent until you approve it." },
  { icon: <Gift className="size-5" />, title: "Referrals", body: "Guests share an invite from their wallet; both get points on the friend's first visit, capped so it can't be gamed." },
  { icon: <Plug className="size-5" />, title: "Any POS", body: "Signed webhook and API for any POS, CSV import for the rest, and the counter screen when there's no integration at all." },
];

const FAQ = [
  ["Do guests need to download an app?", "No. They join with their number at the counter or by scanning a QR code, and see their points in a web wallet opened from WhatsApp."],
  ["What does WhatsApp cost?", "Meta charges per message, and marketing messages cost several times more than utility ones. The current rates we use are on the pricing page. We pass them through at cost, show the total before every send and stop at your monthly cap."],
  ["Is my data mine?", "Yes. Download every guest, bill, point and message as CSV on any plan, including Free. We never sell or share guest data. Your WhatsApp number stays in your own Meta account."],
  ["Can I cancel?", "Monthly billing, cancel any time. You keep access until the end of the period, then move to Free. Nothing is deleted."],
  ["My POS isn't listed.", "Any POS that can send a web request works with our webhook. Otherwise import a CSV export, or use the counter screen: it only needs a phone number and an amount."],
];

export default async function Home() {
  const [cards, plans] = await Promise.all([getRateCards(), getPlans()]);
  const rates = ratesFrom(cards);
  const exampleMonthly = rates.marketingMicro ? Math.round((8000 * rates.marketingMicro) / 1e6 / 100) * 100 : null;

  return (
    <div>
      <section className="relative overflow-hidden bg-brand-950 text-white">
        <div aria-hidden className="bg-grid absolute inset-0 [mask-image:radial-gradient(ellipse_at_top,black,transparent_75%)]" />
        <div aria-hidden className="absolute -top-40 left-1/2 size-[42rem] -translate-x-1/2 rounded-full bg-brand-500/30 blur-3xl" />
        <div aria-hidden className="absolute top-80 -right-40 size-96 rounded-full bg-saffron-500/15 blur-3xl" />
        <div className="relative mx-auto max-w-6xl px-4 pt-20 text-center sm:px-6 sm:pt-28">
          <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3.5 py-1.5 text-xs font-medium text-brand-100 ring-1 ring-white/15 backdrop-blur">
            <ShieldCheck className="size-3.5" /> Honest pricing · your data · your WhatsApp number
          </span>
          <h1 className="mx-auto mt-6 max-w-4xl text-5xl leading-[1.05] font-semibold tracking-tight sm:text-6xl lg:text-7xl">
            Turn first visits into <span className="bg-linear-to-r from-brand-200 via-brand-300 to-amber-300 bg-clip-text text-transparent">regulars</span>.
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-lg text-white/70 sm:text-xl">
            Loyalty, WhatsApp, offers and feedback for restaurants, on top of any POS. See what each message costs before you send it, and what it really earned after.
          </p>
          <div className="mt-10 flex flex-wrap justify-center gap-3">
            <a href={`${APP_URL}/login`} className="inline-flex h-12 items-center gap-2 rounded-xl bg-linear-to-b from-brand-400 to-brand-600 px-6 text-base font-semibold text-white shadow-[0_10px_30px_-10px_rgb(26_157_122/0.8)] hover:to-brand-700">
              Start free <ArrowRight className="size-4" />
            </a>
            <Link href="/pricing" className="inline-flex h-12 items-center rounded-xl bg-white/10 px-6 text-base font-medium text-white ring-1 ring-white/20 backdrop-blur hover:bg-white/15">
              See pricing
            </Link>
          </div>
          <ul className="mt-8 flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-white/60">
            {["Free plan, no card", "Monthly billing", "Full data export on every plan"].map((x) => (
              <li key={x} className="flex items-center gap-1.5">
                <Check className="size-4 text-brand-300" /> {x}
              </li>
            ))}
          </ul>
          <div className="relative mx-auto mt-16 max-w-5xl">
            <BrowserFrame src="/screens/overview.png" alt="The Wapsi owner dashboard: revenue, visits, new members and returning visits with trends" className="relative z-10 translate-y-6" />
            <PhoneFrame src="/screens/counter.png" alt="The counter screen on a phone" className="absolute -bottom-6 -left-6 z-20 hidden w-52 lg:block" />
            <PhoneFrame src="/screens/wallet.png" alt="A guest's rewards wallet" className="absolute -right-8 -bottom-10 z-20 hidden w-52 lg:block" />
          </div>
        </div>
      </section>
      <p className="bg-stone-50 pt-14 text-center text-xs text-stone-400">Product screenshots with sample data</p>

      <section className="bg-stone-50">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-20 sm:px-6 md:grid-cols-3">
          {[
            { n: "01", icon: <Gift className="size-5" />, t: "Set up your rewards", b: "Pick a template for your café, QSR or restaurant. Tweak the numbers while a simulator shows what guests earn. Live in minutes." },
            { n: "02", icon: <QrCode className="size-5" />, t: "Guests join in seconds", b: "At the counter with just a phone number, or by scanning the QR on the table. No app to download." },
            { n: "03", icon: <BarChart3 className="size-5" />, t: "Bring them back, and prove it", b: "Automatic welcome, birthday and win-back messages, plus campaigns with a test group so you see what really worked." },
          ].map((s) => (
            <div key={s.n}>
              <div className="text-6xl font-semibold tracking-tight text-stone-200">{s.n}</div>
              <span className="mt-4 flex size-11 items-center justify-center rounded-xl bg-linear-to-br from-brand-500 to-brand-700 text-white shadow-lg">{s.icon}</span>
              <h3 className="mt-4 text-lg font-semibold">{s.t}</h3>
              <p className="mt-2 text-stone-600">{s.b}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="features" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-24 sm:px-6">
        <div className="max-w-2xl">
          <span className="text-sm font-semibold tracking-widest text-brand-600 uppercase">The product</span>
          <h2 className="mt-3 text-4xl font-semibold tracking-tight">Everything to bring guests back, in one place</h2>
          <p className="mt-4 text-lg text-stone-600">Built for busy owners: plain language, every number explained, and it works on your phone.</p>
        </div>
        <div className="mt-12 grid gap-5 lg:grid-cols-5">
          <div className="overflow-hidden rounded-3xl bg-stone-950 p-8 text-white lg:col-span-3">
            <FlaskConical className="size-6 text-brand-300" />
            <h3 className="mt-4 text-2xl font-semibold">Proof, not just claims</h3>
            <p className="mt-2 max-w-md text-white/70">Every campaign holds back a random test group. The report shows the extra visits and revenue the message actually caused, kept apart from what those guests would have spent anyway.</p>
            <BrowserFrame src="/screens/report.png" alt="A campaign report comparing messaged guests with a test group" className="mt-8 -mr-24 -mb-24" />
          </div>
          <div className="overflow-hidden rounded-3xl bg-linear-to-br from-brand-50 to-white p-8 ring-1 ring-brand-100 lg:col-span-2">
            <Sparkles className="size-6 text-brand-600" />
            <h3 className="mt-4 text-2xl font-semibold">An assistant that shows its working</h3>
            <p className="mt-2 text-stone-600">Every suggestion shows what it costs, what it could bring back and why. You approve; it only ever creates drafts.</p>
            <BrowserFrame src="/screens/assistant.png" alt="Assistant suggestions with cost and expected return" className="mt-8 -mr-40 -mb-24" />
          </div>
        </div>
        <div className="mt-5 grid gap-px overflow-hidden rounded-3xl bg-stone-200 ring-1 ring-stone-200 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title} className="bg-white p-7 transition-colors hover:bg-stone-50">
              <span className="flex size-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600 ring-1 ring-brand-100">{f.icon}</span>
              <h3 className="mt-4 font-semibold">{f.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-stone-600">{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="relative overflow-hidden bg-brand-950 text-white">
        <div aria-hidden className="bg-grid absolute inset-0 opacity-60" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-16 px-4 py-24 sm:px-6 lg:grid-cols-2">
          <div>
            <span className="text-sm font-semibold tracking-widest text-brand-300 uppercase">At the counter and in their pocket</span>
            <h2 className="mt-3 text-4xl font-semibold tracking-tight">Ten seconds for staff. Two taps for guests.</h2>
            <p className="mt-4 text-lg text-white/70">Staff type a phone number and the bill amount. Guests see their points, next reward and invite link in a wallet opened straight from WhatsApp. No app, no password.</p>
            <ul className="mt-8 space-y-3 text-white/85">
              {["Works offline: bills sync when you're back", "Rewards need the guest's WhatsApp code", "Offer codes and memberships right at the till", "Hindi and English"].map((x) => (
                <li key={x} className="flex items-center gap-3">
                  <span className="flex size-6 items-center justify-center rounded-full bg-brand-500/20 text-brand-200">
                    <Check className="size-3.5" />
                  </span>
                  {x}
                </li>
              ))}
            </ul>
          </div>
          <div className="flex justify-center gap-6">
            <PhoneFrame src="/screens/counter.png" alt="Counter screen" className="w-56 -rotate-3" />
            <PhoneFrame src="/screens/wallet.png" alt="Guest wallet" className="mt-16 w-56 rotate-3" />
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-24 sm:px-6">
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-3xl bg-white p-8 shadow-card ring-1 ring-stone-900/5">
            <IndianRupee className="size-6 text-brand-600" />
            <h2 className="mt-4 text-2xl font-semibold tracking-tight">The message bill is your real cost</h2>
            <p className="mt-3 text-stone-600">
              {exampleMonthly ? (
                <>
                  At Meta&apos;s current rate for marketing messages in India, a café sending 8,000 offers a month pays roughly <strong className="text-stone-900">₹{exampleMonthly.toLocaleString("en-IN")} to Meta</strong> before GST.{" "}
                </>
              ) : (
                "Meta charges for every marketing message you send. "
              )}
              That&apos;s often more than the software. We show it before every send and stop at your monthly cap.
            </p>
            <Link href="/tools/whatsapp-cost" className="mt-6 inline-flex items-center gap-1.5 font-semibold text-brand-700 hover:underline">
              Calculate yours <ArrowRight className="size-4" />
            </Link>
          </div>
          <div className="rounded-3xl bg-white p-8 shadow-card ring-1 ring-stone-900/5">
            <Download className="size-6 text-brand-600" />
            <h2 className="mt-4 text-2xl font-semibold tracking-tight">Your data stays yours</h2>
            <p className="mt-3 text-stone-600">Download every guest, bill, point and message as CSV on every plan, including Free. Your WhatsApp number lives in your own Meta account. Leave any time and take everything with you.</p>
          </div>
        </div>
      </section>

      {plans && (
        <section className="border-y border-stone-200 bg-stone-50">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div>
                <h2 className="text-3xl font-semibold tracking-tight">Simple pricing, monthly</h2>
                <p className="mt-2 text-stone-600">Per outlet, before GST. Two months free if you pay yearly.</p>
              </div>
              <Link href="/pricing" className="inline-flex items-center gap-1.5 font-semibold text-brand-700 hover:underline">
                Compare plans <ArrowRight className="size-4" />
              </Link>
            </div>
            <div className="mt-8 grid gap-4 md:grid-cols-3">
              {plans.map((p) => (
                <div key={p.code} className={`rounded-2xl p-6 ${p.code === "core" ? "bg-brand-950 text-white shadow-xl" : "bg-white ring-1 ring-stone-200"}`}>
                  <div className="font-semibold">{p.name}</div>
                  <div className="mt-3 text-4xl font-semibold tracking-tight">{rs(p.monthly_paise)}</div>
                  <div className={p.code === "core" ? "text-white/60" : "text-stone-500"}>per outlet / month</div>
                  <p className={`mt-4 text-sm ${p.code === "core" ? "text-white/75" : "text-stone-600"}`}>{p.description}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="mx-auto max-w-6xl px-4 py-24 sm:px-6">
        <div className="grid gap-12 lg:grid-cols-3">
          <div>
            <h2 className="text-3xl font-semibold tracking-tight">Questions</h2>
            <p className="mt-3 text-stone-600">We&apos;re new, so there are no customer stories yet. When restaurants share results, we&apos;ll publish them with the method used.</p>
            <div className="mt-6 rounded-2xl bg-stone-50 p-5 ring-1 ring-stone-200">
              <div className="text-sm font-semibold">Not built yet</div>
              <ul className="mt-2 space-y-1.5 text-sm text-stone-600">
                <li>• Petpooja integration (awaiting partner access)</li>
                <li>• Instagram and Google profile posting</li>
                <li>• Online ordering</li>
              </ul>
            </div>
          </div>
          <dl className="divide-y divide-stone-200 rounded-2xl bg-white ring-1 ring-stone-200 lg:col-span-2">
            {FAQ.map(([q, a]) => (
              <div key={q} className="p-6">
                <dt className="font-semibold">{q}</dt>
                <dd className="mt-2 text-stone-600">{a}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
        <div className="relative overflow-hidden rounded-[2rem] bg-brand-950 px-8 py-16 text-center text-white">
          <div aria-hidden className="bg-grid absolute inset-0 [mask-image:radial-gradient(ellipse_at_center,black,transparent_70%)]" />
          <div aria-hidden className="absolute -bottom-32 left-1/2 size-96 -translate-x-1/2 rounded-full bg-brand-500/40 blur-3xl" />
          <h2 className="relative text-4xl font-semibold tracking-tight sm:text-5xl">Your next regular is at the counter today</h2>
          <p className="relative mx-auto mt-4 max-w-lg text-white/70">Set up your rewards, enrol your first guest and see your numbers. No card, no lock-in.</p>
          <a href={`${APP_URL}/login`} className="relative mt-8 inline-flex h-12 items-center gap-2 rounded-xl bg-white px-6 font-semibold text-brand-900 hover:bg-brand-50">
            Create your free account <ArrowRight className="size-4" />
          </a>
        </div>
      </section>
    </div>
  );
}
