import { AggregatorTool } from "@/components/Calculators";

export const metadata = { title: "Aggregator true-cost calculator" };

export default function Page() {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 px-4 py-12">
      <h1 className="text-3xl font-bold">What do you really keep from a delivery-app order?</h1>
      <AggregatorTool />
    </div>
  );
}
