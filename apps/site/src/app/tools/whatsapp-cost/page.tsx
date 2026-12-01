import { WhatsAppCostTool } from "@/components/Calculators";
import { getRateCards, ratesFrom } from "@/lib/data";

export const metadata = { title: "WhatsApp cost and ROI calculator" };
export const revalidate = 300;

export default async function Page() {
  const rates = ratesFrom(await getRateCards());
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 px-4 py-12">
      <h1 className="text-3xl font-bold">What do my WhatsApp offers really cost?</h1>
      <p className="text-stone-700">Meta charges per message. Most tools don't show you this up front. Here's the maths, including GST.</p>
      <WhatsAppCostTool rates={rates} />
    </div>
  );
}
