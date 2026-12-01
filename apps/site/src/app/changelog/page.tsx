export const metadata = { title: "Changelog" };

const ENTRIES = [
  {
    date: "1 December 2026",
    title: "Phase 1 preview",
    items: [
      "Rewards programs: points on spend, points per visit, stamp cards, cashback, with templates and a live simulator.",
      "Counter screen for staff: enrol a guest and record a bill in seconds, with OTP redemption.",
      "Bills from any POS via signed webhook or API, CSV import, or the counter screen.",
      "WhatsApp campaigns with pre-send cost estimate, monthly budget cap and an automatic test group.",
      "Welcome, birthday and win-back messages.",
      "Full data export on every plan.",
      "Beta: WhatsApp connection runs in demo-sandbox mode until our Meta app approval completes.",
    ],
  },
];

export default function Changelog() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-3xl font-bold">Changelog</h1>
      {ENTRIES.map((e) => (
        <section key={e.date} className="mt-8">
          <h2 className="text-xl font-semibold">{e.title}</h2>
          <p className="text-sm text-stone-600">{e.date}</p>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-stone-800">
            {e.items.map((i) => <li key={i}>{i}</li>)}
          </ul>
        </section>
      ))}
    </div>
  );
}
