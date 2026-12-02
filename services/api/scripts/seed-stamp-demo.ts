/**
 * Adds a second, clearly-labelled DEMO restaurant for showing the stamp card + scan-to-collect:
 * a café on "buy 6 coffees, get the 7th free", with a few dozen guests part-way through their cards.
 * Same owner as the main demo (demo@wapsi.example): switch restaurants from the sidebar.
 *
 *   pnpm --filter @wapsi/api seed:stamp-demo
 * Idempotent: does nothing if the café already exists. Synthetic data only.
 */
import { createPool } from "@wapsi/db";
import { FakeProvider } from "@wapsi/messaging";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { LogNotifier, makeProviderFor } from "../src/deps.js";

const NAME = "Brew & Batter Café (DEMO)";
const FIRST = ["Aarav", "Diya", "Kabir", "Meera", "Rohan", "Isha", "Vivaan", "Anaya", "Arjun", "Sara", "Reyansh", "Tara", "Neel", "Kiara", "Dev", "Myra", "Yash", "Zoya", "Kunal", "Riya"];
const LAST = ["Malhotra", "Bose", "Chopra", "Iyer", "Gill", "Kapoor", "Sethi", "Rao"];
const DAY = 86_400_000;
let seed = 7;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to seed demo data in production mode");
  const cfg = loadConfig({ exposeDevOtp: true, rateLimit: { perIp: 1e9, perTenant: 1e9, publicPerMinute: 1e9, authPerMinute: 1e9 } });
  const db = createPool(cfg.databaseUrl, 4);
  const fake = new FakeProvider();
  const app = await buildApp({ db, cfg, fakeProvider: fake, providerFor: makeProviderFor(cfg, fake), notifier: new LogNotifier(() => {}, true), enqueueCampaign: async () => {} }, { docs: false });
  const call = async (method: "GET" | "POST" | "PUT", url: string, payload: unknown, cookie: string, headers: Record<string, string> = {}) => {
    const r = await app.inject({ method, url, payload: payload as object, headers: { cookie, ...headers } });
    if (r.statusCode >= 400) throw new Error(`${method} ${url} → ${r.statusCode} ${r.body}`);
    return r.json();
  };
  const { devCode } = (await app.inject({ method: "POST", url: "/v1/auth/otp/request", payload: { email: "demo@wapsi.example" } })).json();
  const v = await app.inject({ method: "POST", url: "/v1/auth/otp/verify", payload: { email: "demo@wapsi.example", code: devCode } });
  const cookie = String(v.headers["set-cookie"]).split(";")[0]!;
  const memberships = v.json().memberships as { org_name: string }[];
  if (memberships.some((m) => m.org_name === NAME)) {
    console.log(`${NAME} already exists.`);
    await app.close();
    await db.end();
    return;
  }

  const org = await call("POST", "/v1/orgs", { name: NAME, outletName: "Hauz Khas", city: "New Delhi", stateCode: "07" }, cookie);
  await call("PUT", `/v1/outlets/${org.outletId}`, { address: "Hauz Khas Village, New Delhi", googleReviewUrl: "https://g.page/r/demo-brew-batter/review" }, cookie);
  const prog = await call("POST", "/v1/programs", { brandId: org.brandId, templateId: "cafe", name: "Coffee Card" }, cookie);
  await call("POST", `/v1/programs/${prog.id}/publish`, { effectiveFrom: new Date(Date.now() - 120 * DAY).toISOString() }, cookie);

  // 36 guests part-way through their cards (1–6 visits, days apart so fraud rules don't hold them).
  let bills = 0;
  for (let i = 0; i < 36; i++) {
    const phone = `9${String(720000000 + i * 104729).padStart(9, "0")}`;
    const name = `${FIRST[i % FIRST.length]} ${LAST[i % LAST.length]}`;
    const visits = 1 + Math.floor(rand() * 6);
    let daysAgo = 10 + Math.floor(rand() * 70);
    for (let k = 0; k < visits; k++) {
      await call(
        "POST",
        "/v1/bills",
        { outletId: org.outletId, phone, name, totalPaise: 18000 + Math.floor(rand() * 30) * 1000, billedAt: new Date(Date.now() - daysAgo * DAY - Math.floor(rand() * 8) * 3600_000).toISOString(), consent: { whatsappTransactional: true, whatsappMarketing: rand() < 0.6 } },
        cookie,
        { "idempotency-key": `stamp-demo-${i}-${k}` },
      );
      bills++;
      daysAgo = Math.max(1, daysAgo - (3 + Math.floor(rand() * 10)));
    }
  }
  console.log(`${NAME}: ${bills} bills for 36 guests on the stamp card.`);
  await app.close();
  await db.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
