/**
 * Bill-ingestion load test against a running API (Node, no extra tools).
 * k6 equivalent for staging/CI: infra/k6/bills.js
 *
 *   API_URL=http://localhost:4000 REQUESTS=5000 CONCURRENCY=50 pnpm --filter @wapsi/api exec tsx scripts/load-bills.ts
 *
 * Signs up a fresh tenant, publishes a program, then posts counter bills (new + returning guests,
 * unique idempotency keys) and reports latency percentiles. Target: p95 < 300 ms.
 */
const API = process.env.API_URL ?? "http://localhost:4000";
const REQUESTS = Number(process.env.REQUESTS ?? 5000);
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 50);
const GUESTS = Number(process.env.GUESTS ?? 2000);

async function j(method: string, path: string, body: unknown, cookie?: string, extra: Record<string, string> = {}) {
  const r = await fetch(`${API}${path}`, { method, headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, headers: r.headers, body: (await r.json().catch(() => ({}))) as any };
}

async function main() {
  const email = `load-${Date.now()}@example.com`;
  const otp = await j("POST", "/v1/auth/otp/request", { email });
  if (!otp.body.devCode) throw new Error("Dev OTP not exposed; run the API with NODE_ENV!=production");
  const v = await j("POST", "/v1/auth/otp/verify", { email, code: otp.body.devCode });
  const cookie = (v.headers.get("set-cookie") ?? "").split(";")[0]!;
  const org = (await j("POST", "/v1/orgs", { name: "Load Test Cafe", stateCode: "29" }, cookie)).body;
  const prog = (await j("POST", "/v1/programs", { brandId: org.brandId, templateId: "casual_dining" }, cookie)).body;
  await j("POST", `/v1/programs/${prog.id}/publish`, { effectiveFrom: new Date(Date.now() - 60_000).toISOString() }, cookie);

  const lat: number[] = [];
  let errors = 0;
  let next = 0;
  const started = performance.now();
  async function worker() {
    while (next < REQUESTS) {
      const i = next++;
      const phone = `9${String(700000000 + (i % GUESTS) * 31).padStart(9, "0")}`;
      const t0 = performance.now();
      const r = await fetch(`${API}/v1/bills`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie, "idempotency-key": `load-${started}-${i}` },
        body: JSON.stringify({ outletId: org.outletId, phone, totalPaise: 50000 + (i % 97) * 137, billedAt: new Date(Date.now() - (i % 5000) * 1000).toISOString(), items: [{ name: "Thali", category: "Mains", amountPaise: 40000 }, { name: "Lassi", category: "Drinks", amountPaise: 8000 }] }),
      });
      await r.arrayBuffer();
      lat.push(performance.now() - t0);
      if (r.status !== 200) errors++;
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const secs = (performance.now() - started) / 1000;
  lat.sort((a, b) => a - b);
  const pct = (p: number) => lat[Math.min(lat.length - 1, Math.floor((p / 100) * lat.length))]!.toFixed(1);
  console.log(JSON.stringify({ requests: REQUESTS, concurrency: CONCURRENCY, errors, seconds: +secs.toFixed(1), rps: +(REQUESTS / secs).toFixed(0), p50_ms: +pct(50), p95_ms: +pct(95), p99_ms: +pct(99), max_ms: +lat[lat.length - 1]!.toFixed(1) }, null, 2));
  if (Number(pct(95)) >= 300 || errors > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
