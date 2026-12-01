export const metadata = { title: "API docs" };

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

const CODE_BILL = `curl -X POST ${API}/v1/bills \\
  -H "Authorization: Bearer wk_<prefix>_<secret>" \\
  -H "Idempotency-Key: 7f9c2d0e-pos-bill-1001" \\
  -H "Content-Type: application/json" \\
  -d '{ "outletId": "<outlet uuid>", "phone": "9876543210", "totalPaise": 80000, "taxPaise": 4000 }'`;

const CODE_HOOK = `POST /v1/ingest/<integration id>
X-Wapsi-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>

{ "bills": [ {
    "external_id": "POS-1001",
    "billed_at": "2026-12-01T13:05:00+05:30",
    "status": "paid",
    "total_paise": 80000, "tax_paise": 4000,
    "customer": { "phone": "9876543210", "name": "Asha" },
    "items": [ { "name": "Masala chai", "category": "Drinks", "amount_paise": 6000 } ]
} ] }`;

export default function Docs() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-12">
      <h1 className="text-3xl font-bold">API and integration docs</h1>
      <p className="text-stone-700">
        Full reference (OpenAPI): <a className="text-brand-800 underline" href={`${API}/docs`}>{API}/docs</a>. Amounts are in paise (₹1 = 100). Every write that touches points or money takes an idempotency key, so retries are always safe.
      </p>
      <section>
        <h2 className="text-xl font-semibold">Record a bill (API key)</h2>
        <pre className="mt-2 overflow-x-auto rounded-lg bg-stone-900 p-4 text-sm text-stone-100"><code>{CODE_BILL}</code></pre>
        <p className="mt-2 text-sm text-stone-700">Sending the same Idempotency-Key again returns the original result. Points are credited exactly once.</p>
      </section>
      <section>
        <h2 className="text-xl font-semibold">POS webhook</h2>
        <pre className="mt-2 overflow-x-auto rounded-lg bg-stone-900 p-4 text-sm text-stone-100"><code>{CODE_HOOK}</code></pre>
        <p className="mt-2 text-sm text-stone-700">Requests older than 5 minutes are rejected. Re-send a bill with "status": "refunded" to reverse its points.</p>
      </section>
      <section>
        <h2 className="text-xl font-semibold">CSV import</h2>
        <p className="text-sm text-stone-700">From Settings → Connect your POS. Needs a mobile number and an amount column; date, bill number, name and birthday are optional. Dates like 01/12/2026 are read as Indian day/month/year in IST.</p>
      </section>
    </div>
  );
}
