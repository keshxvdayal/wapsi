/**
 * Seeds a clearly-labelled DEMO restaurant through the real API (same validation, ledger and
 * consent paths as production). The numbers are synthetic: never present them as customer results.
 *
 *   pnpm --filter @wapsi/api seed:demo
 * Sign in as demo@wapsi.example (dev OTP is shown on screen). Cashiers: cashier1..3@wapsi.example
 */
import { createPool, withSystem } from "@wapsi/db";
import { FakeProvider } from "@wapsi/messaging";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { LogNotifier, makeProviderFor } from "../src/deps.js";
import { dispatchCampaign } from "../src/modules/campaigns.js";

const FIRST = ["Aarav", "Diya", "Kabir", "Ananya", "Vihaan", "Isha", "Arjun", "Meera", "Rohan", "Sana", "Kiran", "Neha", "Rahul", "Pooja", "Imran", "Fatima", "Joseph", "Priya", "Aditya", "Zoya", "Nikhil", "Tara", "Farhan", "Lakshmi", "Dev", "Ritika", "Sameer", "Anjali", "Varun", "Kavya"];
const LAST = ["Sharma", "Iyer", "Khan", "Reddy", "Das", "Nair", "Gupta", "Singh", "Fernandes", "Patel", "Menon", "Rao", "Bose", "Kapoor", "Mehta", "Joshi", "Pillai", "Sinha", "Chatterjee", "Desai"];
const MENU = [
  { name: "Masala chai", category: "Drinks", price: 6000 },
  { name: "Filter coffee", category: "Drinks", price: 7000 },
  { name: "Cold coffee", category: "Drinks", price: 15000 },
  { name: "Iced lemon tea", category: "Drinks", price: 12000 },
  { name: "Bun maska", category: "Snacks", price: 8000 },
  { name: "Vada pav", category: "Snacks", price: 9000 },
  { name: "Cheese toast", category: "Snacks", price: 14000 },
  { name: "Paneer roll", category: "Mains", price: 19000 },
  { name: "Chicken keema pav", category: "Mains", price: 24000 },
  { name: "Veg thali", category: "Mains", price: 26000 },
  { name: "Banana walnut cake", category: "Desserts", price: 13000 },
  { name: "Brownie", category: "Desserts", price: 12000 },
];

let seed = 20261201;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const pick = <T,>(a: readonly T[]) => a[Math.floor(rand() * a.length)]!;
const DAY = 86_400_000;

/** A plausible IST time of day for a visit: breakfast, lunch and evening peaks. */
function visitTime(dayStart: number): Date {
  const r = rand();
  const hour = r < 0.25 ? 8 + rand() * 3 : r < 0.6 ? 12 + rand() * 3 : r < 0.95 ? 17 + rand() * 4 : 15 + rand() * 2;
  return new Date(dayStart + hour * 3600_000 - 330 * 60_000);
}

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to seed demo data in production");
  const cfg = loadConfig({ exposeDevOtp: true, rateLimit: { perIp: 1e9, perTenant: 1e9, publicPerMinute: 1e9, authPerMinute: 1e9 } });
  const db = createPool(cfg.databaseUrl, 10);
  const fake = new FakeProvider();
  const app = await buildApp({ db, cfg, fakeProvider: fake, providerFor: makeProviderFor(cfg, fake), notifier: new LogNotifier(() => {}, true), enqueueCampaign: async () => {} });
  const call = async (method: "GET" | "POST" | "PUT", url: string, payload: unknown, cookie: string | null, headers: Record<string, string> = {}) => {
    const r = await app.inject({ method, url, payload: payload as object, headers: { ...(cookie ? { cookie } : {}), ...headers } });
    if (r.statusCode >= 400) throw new Error(`${method} ${url} → ${r.statusCode} ${r.body}`);
    return r.headers["content-type"]?.toString().includes("json") ? r.json() : r.body;
  };
  const login = async (email: string) => {
    const { devCode } = await call("POST", "/v1/auth/otp/request", { email }, null);
    const v = await app.inject({ method: "POST", url: "/v1/auth/otp/verify", payload: { email, code: devCode } });
    return { cookie: String(v.headers["set-cookie"]).split(";")[0]!, memberships: v.json().memberships as unknown[] };
  };

  const owner = await login("demo@wapsi.example");
  if (owner.memberships.length) {
    console.log("Demo tenant already exists. Recreate the database to reseed.");
    await app.close();
    await db.end();
    return;
  }
  const o = owner.cookie;
  const org = await call("POST", "/v1/orgs", { name: "Chai & Crumbs (DEMO)", outletName: "Indiranagar", city: "Bengaluru", stateCode: "29" }, o);
  await call("POST", "/v1/billing/change", { planCode: "growth", interval: "month", outlets: 2 }, o);
  const outlet2 = await call("POST", "/v1/outlets", { brandId: org.brandId, name: "Koramangala", city: "Bengaluru", stateCode: "29" }, o);
  const outlets = [org.outletId as string, outlet2.id as string];
  for (const [i, id] of outlets.entries())
    await call("PUT", `/v1/outlets/${id}`, { address: i ? "80 Feet Rd, Koramangala" : "12th Main, Indiranagar", googleReviewUrl: "https://g.page/r/demo-chai-crumbs/review" }, o);

  const prog = await call("POST", "/v1/programs", { brandId: org.brandId, templateId: "qsr", name: "Chai & Crumbs Rewards" }, o);
  const rules = (await call("GET", `/v1/programs/${prog.id}`, undefined, o)).program.draft_rules;
  rules.bonuses.firstVisit = 20;
  rules.tiers = [{ name: "Gold", thresholdVisits: 12, multiplierBps: 15000 }];
  await call("PUT", `/v1/programs/${prog.id}`, { rules }, o);
  await call("POST", `/v1/programs/${prog.id}/publish`, { effectiveFrom: new Date(Date.now() - 400 * DAY).toISOString() }, o);
  await call("PUT", "/v1/referrals/settings", { enabled: true, referrer_bonus: 100, referee_bonus: 50, monthly_cap_per_referrer: 5 }, o);

  const cashiers: string[] = [];
  for (let i = 1; i <= 3; i++) {
    const email = `cashier${i}@wapsi.example`;
    await call("POST", "/v1/team", { email, role: "cashier", outletId: outlets[i === 3 ? 1 : 0] }, o);
    cashiers.push((await login(email)).cookie);
  }
  await call("POST", "/v1/team", { email: "manager@wapsi.example", role: "outlet_manager", outletId: outlets[0] }, o);
  const staffFor = (outletIdx: number) => (outletIdx === 1 ? cashiers[2]! : pick([cashiers[0]!, cashiers[1]!]));
  // Give cashiers display names (system table; seed-only convenience)
  await withSystem(db, async (tx) => {
    for (const [i, n] of ["Ramesh K", "Sunita P", "Ajay M"].entries()) await tx.query("update users set name = $2 where email = $1", [`cashier${i + 1}@wapsi.example`, n]);
    await tx.query("update users set name = 'Demo Owner' where email = 'demo@wapsi.example'");
  });

  // ---- guests and their habits ----
  type Kind = "regular" | "occasional" | "onetime" | "churned" | "new";
  const N = 520;
  const guests = Array.from({ length: N }, (_, i) => {
    const r = rand();
    const kind: Kind = r < 0.14 ? "regular" : r < 0.42 ? "occasional" : r < 0.62 ? "onetime" : r < 0.82 ? "churned" : "new";
    return {
      phone: `9${String(810000000 + i * 7919).padStart(9, "0")}`,
      name: `${FIRST[i % FIRST.length]} ${LAST[Math.floor(i / FIRST.length) % LAST.length]}`,
      kind,
      outlet: rand() < 0.62 ? 0 : 1,
      consent: rand() < 0.78,
      birthday: rand() < 0.4 ? `${String(1 + Math.floor(rand() * 12)).padStart(2, "0")}-${String(1 + Math.floor(rand() * 28)).padStart(2, "0")}` : undefined,
      favourite: pick(MENU),
    };
  });

  const today = new Date();
  const todayIst = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) ; // approx day anchor
  type Visit = { g: number; at: Date };
  const visits: Visit[] = [];
  guests.forEach((g, gi) => {
    const start = g.kind === "new" ? 2 + Math.floor(rand() * 26) : 30 + Math.floor(rand() * 170);
    const end = g.kind === "churned" ? 45 + Math.floor(rand() * 90) : 0;
    let d = start;
    let first = true;
    while (d >= end && d >= 0) {
      visits.push({ g: gi, at: visitTime(todayIst - d * DAY) });
      if (g.kind === "onetime" || (g.kind === "new" && rand() < 0.75)) break;
      const gap = g.kind === "regular" ? 3 + rand() * 7 : g.kind === "occasional" ? 14 + rand() * 30 : g.kind === "new" ? 5 + rand() * 10 : 8 + rand() * 20;
      d -= Math.max(1, Math.round(gap * (first ? 1.3 : 1)));
      first = false;
    }
  });
  // Walk-in bills with no phone (about 30% of traffic)
  for (let d = 180; d >= 0; d--) for (let k = 0; k < 3 + Math.floor(rand() * 4); k++) visits.push({ g: -1, at: visitTime(todayIst - d * DAY) });
  visits.sort((a, b) => a.at.getTime() - b.at.getTime());

  const campaignDay = Date.now() - 24 * DAY;
  const seen = new Set<number>();
  let bills = 0;
  const postBill = async (v: Visit, i: number) => {
    const g = v.g >= 0 ? guests[v.g]! : null;
    const outletIdx = g ? (rand() < 0.85 ? g.outlet : 1 - g.outlet) : rand() < 0.6 ? 0 : 1;
    const nItems = 1 + Math.floor(rand() * 3);
    const items = Array.from({ length: nItems }, (_, k) => (k === 0 && g && rand() < 0.6 ? g.favourite : pick(MENU))).map((m) => ({ name: m.name, category: m.category, amountPaise: m.price }));
    const sub = items.reduce((s, x) => s + x.amountPaise, 0);
    const tax = Math.round(sub * 0.05);
    const first = g && !seen.has(v.g);
    if (g) seen.add(v.g);
    await call(
      "POST",
      "/v1/bills",
      {
        outletId: outlets[outletIdx],
        ...(g ? { phone: g.phone, name: g.name } : {}),
        totalPaise: sub + tax,
        taxPaise: tax,
        billedAt: v.at.toISOString(),
        items,
        ...(first ? { consent: { whatsappTransactional: g!.consent, whatsappMarketing: g!.consent && rand() < 0.85 }, birthday: g!.birthday } : {}),
      },
      staffFor(outletIdx),
      { "idempotency-key": `demo-bill-${i}` },
    );
    bills++;
  };

  // Phase 1: history up to the campaign
  const before = visits.filter((v) => v.at.getTime() < campaignDay);
  const after = visits.filter((v) => v.at.getTime() >= campaignDay);
  for (const [i, v] of before.entries()) await postBill(v, i);

  // Campaign: win back guests away 30+ days (sent 24 days ago)
  await call("POST", "/v1/whatsapp/connect-demo", {}, o);
  await call("PUT", "/v1/settings/messaging", { monthlyCapMicro: 1_500_000_000 }, o);
  const t = await call("POST", "/v1/templates", { name: "winback_30", language: "en", category: "marketing", body: "Hi {{1}}, we haven't seen you at {{2}} in a while! Your points are waiting. Reply STOP to opt out." }, o);
  await call("POST", `/v1/templates/${t.template.id}/submit`, {}, o);
  for (const [name, body, lang] of [
    ["welcome_en", "Hi {{1}}, welcome to {{2}} rewards. You'll earn points on every visit.", "en"],
    ["birthday_en", "Happy birthday {{1}}! Celebrate with us at {{2}} this week, a treat is on us. Reply STOP to opt out.", "en"],
    ["winback_hi", "नमस्ते {{1}}, काफ़ी समय हो गया! {{2}} पर आपके रिवॉर्ड्स आपका इंतज़ार कर रहे हैं। बंद करने के लिए STOP लिखें।", "hi"],
  ] as const) {
    const x = await call("POST", "/v1/templates", { name, language: lang, category: name.startsWith("welcome") ? "utility" : "marketing", body }, o);
    await call("POST", `/v1/templates/${x.template.id}/submit`, {}, o);
    if (name === "welcome_en") await call("PUT", "/v1/journeys/welcome", { templateId: x.template.id, enabled: true }, o);
    if (name === "birthday_en") await call("PUT", "/v1/journeys/birthday", { templateId: x.template.id, enabled: true, config: { daysEarly: 3 } }, o);
  }
  const camp = await call("POST", "/v1/campaigns", { name: "Win back: away 30+ days", templateId: t.template.id, audience: { lastVisitDaysMin: 30 }, holdoutBps: 1500 }, o);
  await call("POST", `/v1/campaigns/${camp.id}/approve`, {}, o);
  await dispatchCampaign({ db, providerFor: makeProviderFor(cfg, fake), maxPerSecond: 1e6, now: () => new Date(new Date().setUTCHours(6, 30)), sleep: async () => {} }, org.tenantId, camp.id);
  const treated = new Set<string>();
  await withSystem(db, async (tx) => {
    await tx.query("update campaigns set started_at = $2, finished_at = $2 where id = $1", [camp.id, new Date(campaignDay)]);
    await tx.query("update campaign_recipients set sent_at = $2 where campaign_id = $1 and sent_at is not null", [camp.id, new Date(campaignDay + 3600_000)]);
    const r = await tx.query<{ phone_last4: string; grp: string }>("select g.phone_last4, r.grp from campaign_recipients r join guests g on g.id = r.guest_id where r.campaign_id = $1 and r.status <> 'suppressed'", [camp.id]);
    for (const row of r.rows) if (row.grp === "treated") treated.add(row.phone_last4);
  });
  // DEMO: simulate that some messaged lapsed guests came back (synthetic, labelled demo data)
  guests.forEach((g, gi) => {
    if (treated.has(g.phone.slice(-4)) && rand() < 0.3) after.push({ g: gi, at: visitTime(todayIst - Math.floor(3 + rand() * 18) * DAY) });
  });
  after.sort((a, b) => a.at.getTime() - b.at.getTime());
  for (const [i, v] of after.entries()) await postBill(v, before.length + i);

  // Draft campaign aimed at a segment
  await call("POST", "/v1/campaigns", { name: "At-risk regulars: we miss you", templateId: t.template.id, audience: { segment: "at_risk" } }, o);

  // A couple of suspicious repeats for the held-bill queue
  const regular = guests.find((g) => g.kind === "regular")!;
  for (let k = 0; k < 2; k++)
    await call("POST", "/v1/bills", { outletId: outlets[0], phone: regular.phone, totalPaise: 31500, billedAt: new Date(Date.now() - 2 * 3600_000 + k * 30_000).toISOString() }, cashiers[0]!, { "idempotency-key": `demo-dup-${k}` });

  // Redemptions by guests with enough points
  const list = await call("GET", "/v1/guests?segment=champions&limit=40", undefined, o);
  let redeemed = 0;
  for (const g of list.items.slice(0, 25)) {
    const look = await call("GET", `/v1/guests/${g.id}`, undefined, o);
    if (look.balance < 100) continue;
    const units = Math.min(look.balance, 100 + Math.floor(rand() * 3) * 50);
    const r = await call("POST", "/v1/redemptions", { guestId: g.id, outletId: outlets[0], billTotalPaise: 60000, units }, cashiers[0]!);
    await call("POST", `/v1/redemptions/${r.redemptionId}/confirm`, { otp: r.devOtp }, cashiers[0]!);
    redeemed++;
  }

  // Referrals: loyal guests invite friends
  const loyal = await call("GET", "/v1/guests?segment=loyal&limit=12", undefined, o);
  let referred = 0;
  for (const [i, g] of loyal.items.entries()) {
    const prof = await call("GET", `/v1/guests/${g.id}`, undefined, o);
    const links = await call("GET", `/v1/outlets/${outlets[0]}/links`, undefined, o);
    const token = links.joinUrl.split("/join/")[1];
    const friendPhone = `9${String(870000000 + i * 104729).padStart(9, "0")}`;
    await call("POST", `/v1/public/join/${token}`, { phone: friendPhone, name: `${pick(FIRST)} ${pick(LAST)}`, acceptRewardsMessages: true, marketing: true, ref: prof.referral.code }, null);
    if (i % 3 !== 2) await call("POST", "/v1/bills", { outletId: outlets[0], phone: friendPhone, totalPaise: 35000 + i * 1000, billedAt: new Date(Date.now() - (i + 1) * DAY).toISOString() }, cashiers[1]!, { "idempotency-key": `demo-ref-${i}` });
    referred++;
  }

  // Rewards catalogue, offers and memberships
  const items = [];
  for (const [name, emoji, cost, value] of [["Free filter coffee", "☕", 120, 7000], ["Free bun maska", "🍞", 150, 8000], ["Brownie on us", "🍫", 200, 12000], ["Veg thali", "🍛", 450, 26000]] as const)
    items.push(await call("POST", "/v1/reward-items", { name, emoji, costUnits: cost, valuePaise: value }, o));
  await call("POST", "/v1/offers", { code: "WELCOME20", title: "20% off your second visit", kind: "percent", percentBps: 2000, maxDiscountPaise: 10000, minBillPaise: 30000 }, o);
  await call("POST", "/v1/offers", { code: "COMEBACK100", title: "₹100 off: we missed you", kind: "flat", flatPaise: 10000, minBillPaise: 50000 }, o);
  await call("POST", "/v1/offers", { code: "FREEBROWNIE", title: "Free brownie with any meal", kind: "free_item", freeItem: "Brownie", totalLimit: 100 }, o);
  const club = await call("POST", "/v1/membership-plans", { name: "Chai Club", pricePaise: 49900, durationDays: 30, discountBps: 1000, pointsMultiplierBps: 20000, perks: "Free refill on filter coffee" }, o);
  const gold = await call("POST", "/v1/membership-plans", { name: "Gold Year", pricePaise: 399900, durationDays: 365, discountBps: 1500, pointsMultiplierBps: 20000, perks: "Priority seating on weekends" }, o);
  const regulars = (await call("GET", "/v1/guests?segment=champions&limit=60", undefined, o)).items;
  let sold = 0;
  let offersUsed = 0;
  for (const [i, g] of regulars.entries()) {
    if (i < 16) {
      await call("POST", "/v1/memberships/sell", { planId: i % 5 === 0 ? gold.id : club.id, guestId: g.id, outletId: outlets[0], paymentMethod: pick(["upi", "upi", "cash", "card"]), idempotencyKey: `demo-mem-${i}` }, cashiers[0]!);
      sold++;
    }
    if (i < 30) {
      try {
        await call("POST", "/v1/offers/apply", { code: pick(["WELCOME20", "COMEBACK100", "FREEBROWNIE"]), outletId: outlets[i % 2]!, billTotalPaise: 55000 + i * 900, guestId: g.id, idempotencyKey: `demo-offer-${i}` }, cashiers[i % 2 === 0 ? 0 : 2]!);
        offersUsed++;
      } catch {
        /* limits can refuse; that's realistic */
      }
    }
    if (i >= 30 && i < 42) {
      const prof = await call("GET", `/v1/guests/${g.id}`, undefined, o);
      const item = items.find((it) => it.cost_units <= prof.balance && it.cost_units >= 120);
      if (item) {
        const r = await call("POST", "/v1/redemptions", { guestId: g.id, outletId: outlets[0], billTotalPaise: 0, units: 0, rewardItemId: item.id }, cashiers[0]!);
        await call("POST", `/v1/redemptions/${r.redemptionId}/confirm`, { otp: r.devOtp }, cashiers[0]!);
        redeemed++;
      }
    }
  }
  await withSystem(db, async (tx) => {
    await tx.query("update guest_memberships set created_at = now() - (random() * interval '25 days') where tenant_id = $1", [org.tenantId]);
    await tx.query("update offer_redemptions set created_at = now() - (random() * interval '25 days') where tenant_id = $1", [org.tenantId]);
  });

  // Feedback over the last 10 weeks, backdated (synthetic)
  const COMMENTS: [number, string, string[]][] = [
    [5, "Best chai in Indiranagar. Staff remember my order!", ["Service", "Food"]],
    [5, "Love the bun maska, quick service even when busy.", ["Food", "Wait time"]],
    [4, "Good food, a bit noisy in the evening.", ["Ambience"]],
    [4, "Great value for the price.", ["Value for money"]],
    [3, "Waited 20 minutes for a cold coffee.", ["Wait time"]],
    [2, "Table wasn't cleaned when we sat down.", ["Cleanliness"]],
    [5, "", []],
    [4, "", ["Food"]],
    [1, "Order was wrong and nobody apologised.", ["Service"]],
  ];
  let fb = 0;
  for (const [idx, oid] of outlets.entries()) {
    const links = await call("GET", `/v1/outlets/${oid}/links`, undefined, o);
    const token = links.feedbackUrl.split("/f/")[1];
    for (let k = 0; k < (idx ? 40 : 75); k++) {
      // Realistic mix for a decent café: ~50% five stars, ~32% four, a tail of unhappy guests.
      const roll = rand() + (idx === 1 ? 0.04 : 0);
      const pickIdx = roll > 0.95 ? 8 : roll > 0.89 ? 5 : roll > 0.82 ? 4 : roll > 0.5 ? pick([2, 3, 7]) : pick([0, 1, 6]);
      const [rating, comment, tags] = COMMENTS[pickIdx]!;
      const g = guests[Math.floor(rand() * guests.length)]!;
      await call("POST", `/v1/public/feedback/${token}`, { rating, comment: comment || undefined, tags, phone: rand() < 0.7 ? g.phone : undefined }, null);
      fb++;
    }
  }
  await withSystem(db, async (tx) => {
    await tx.query("update redemptions set created_at = now() - (random() * interval '20 days') where tenant_id = $1", [org.tenantId]);
    await tx.query("update redemptions set confirmed_at = created_at + interval '2 minutes' where tenant_id = $1 and status = 'confirmed'", [org.tenantId]);
    await tx.query("update guests set created_at = now() - (random() * interval '9 days'), first_seen_at = least(first_seen_at, now() - (random() * interval '9 days')) where tenant_id = $1 and source = 'qr'", [org.tenantId]);
    await tx.query("update feedback set created_at = now() - (random() * interval '70 days') where tenant_id = $1", [org.tenantId]);
    await tx.query("update feedback set created_at = now() - (random() * interval '3 days') where tenant_id = $1 and rating <= 2 and id in (select id from feedback where tenant_id = $1 and rating <= 2 limit 3)", [org.tenantId]);
    await tx.query("update feedback set status = 'resolved', resolution_note = 'Called the guest and apologised; next coffee on us.', resolved_at = created_at + interval '3 hours' where tenant_id = $1 and rating <= 3 and created_at < now() - interval '7 days'", [org.tenantId]);
  });

  console.log(`Seeded DEMO "Chai & Crumbs (DEMO)": ${N} guests, ${bills} bills, 2 outlets, ${redeemed} redemptions, ${referred} referrals, ${fb} feedback, ${sold} memberships, ${offersUsed} offer uses, 1 sent + 1 draft campaign.`);
  console.log("Owner: demo@wapsi.example · Cashiers: cashier1..3@wapsi.example");
  await app.close();
  await db.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
