import Link from "next/link";

export const metadata = { title: "Free tools" };

const TOOLS = [
  ["/tools/whatsapp-cost", "WhatsApp cost and ROI calculator", "What a month of offers costs at Meta's rate, and how many extra visits you'd need to break even."],
  ["/tools/loyalty-simulator", "Loyalty simulator", "Pick a program, enter a bill, see what the guest earns and what it costs you."],
  ["/tools/aggregator-cost", "Aggregator true-cost calculator", "What you really keep from a delivery-app order after commission, fees, discounts and GST."],
] as const;

export default function Tools() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-12">
      <h1 className="text-3xl font-bold">Free tools</h1>
      <p className="mt-2 text-stone-700">No sign-up. Nothing you type is stored.</p>
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {TOOLS.map(([href, title, body]) => (
          <Link key={href} href={href} className="rounded-xl border border-stone-200 bg-white p-5 hover:border-brand-600">
            <h2 className="font-semibold text-brand-800">{title}</h2>
            <p className="mt-2 text-sm text-stone-700">{body}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
