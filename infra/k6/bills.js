// k6 load test for bill ingestion (staging). Usage:
//   k6 run -e API_URL=https://api.staging.example -e API_KEY=wk_... -e OUTLET_ID=... infra/k6/bills.js
// Uses an outlet API key (Growth plan) so it exercises the same path as POS integrations.
import http from "k6/http";
import { check } from "k6";
import { uuidv4 } from "https://jslib.k6.io/k6-utils/1.4.0/index.js";

export const options = {
  scenarios: {
    // Design target: 500k bills/day ≈ 6/s average; test a 10x busy-hour peak plus burst.
    peak: { executor: "constant-arrival-rate", rate: 60, timeUnit: "1s", duration: "5m", preAllocatedVUs: 50, maxVUs: 200 },
    burst: { executor: "ramping-arrival-rate", startRate: 60, timeUnit: "1s", stages: [{ target: 300, duration: "1m" }, { target: 60, duration: "1m" }], preAllocatedVUs: 100, maxVUs: 400, startTime: "5m" },
  },
  thresholds: { "http_req_duration{scenario:peak}": ["p(95)<300"], http_req_failed: ["rate<0.001"] },
};

export default function () {
  const phone = `9${String(700000000 + Math.floor(Math.random() * 200000) * 31).padStart(9, "0")}`;
  const res = http.post(
    `${__ENV.API_URL}/v1/bills`,
    JSON.stringify({ outletId: __ENV.OUTLET_ID, phone, totalPaise: 30000 + Math.floor(Math.random() * 90000) }),
    { headers: { "Content-Type": "application/json", Authorization: `Bearer ${__ENV.API_KEY}`, "Idempotency-Key": uuidv4() } },
  );
  check(res, { "200": (r) => r.status === 200 });
}
