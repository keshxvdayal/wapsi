import { SimulatorTool } from "@/components/Calculators";

export const metadata = { title: "Loyalty simulator" };

export default function Page() {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 px-4 py-12">
      <h1 className="text-3xl font-bold">Loyalty program simulator</h1>
      <p className="text-stone-700">These are the same starting templates and the same calculation the product uses.</p>
      <SimulatorTool />
    </div>
  );
}
