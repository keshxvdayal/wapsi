import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signClaim, parseClaim } from "../src/routes/claims.js";
import { call, liveProgram, makeEnv, ok, phone, signup, type Session, type TestEnv } from "./helpers.js";

/** Scan-to-collect: staff show a one-time QR for a bill; the guest scans it and gets the stamp. */
let env: TestEnv;
let S: Session;
beforeAll(async () => {
  env = await makeEnv();
  S = await signup(env.app);
  await liveProgram(env.app, S, "cafe"); // stamp card: 1 stamp per visit from ₹150, 6 for a free coffee
});
afterAll(() => env.close());

const tokenOf = (url: string) => new URL(url).pathname.split("/").pop()!;
async function newClaim(totalPaise = 25000) {
  const c = await ok(call(env.app, S, "POST", "/v1/counter/claims", { outletId: S.outletId, totalPaise }));
  return { ...c, token: tokenOf(c.url) };
}
const claim = (token: string, body: object) => call(env.app, null, "POST", `/v1/public/claim/${token}`, body);

describe("scan-to-collect stamps", () => {
  it("QR and wallet links point at the site the person is on, not a stale PUBLIC_WEB_URL", async () => {
    const c = await ok(call(env.app, S, "POST", "/v1/counter/claims", { outletId: S.outletId, static: true }, { origin: "https://wapsi-six.vercel.app" }));
    expect(c.url.startsWith("https://wapsi-six.vercel.app/c/")).toBe(true);
    const r = await ok(call(env.app, null, "POST", `/v1/public/claim/${tokenOf(c.url)}`, { phone: phone(), acceptRewardsMessages: true }, { referer: "https://wapsi-six.vercel.app/c/x" }));
    expect(r.walletUrl.startsWith("https://wapsi-six.vercel.app/w/")).toBe(true);
    const bad = await ok(call(env.app, S, "POST", "/v1/counter/claims", { outletId: S.outletId, static: true }, { origin: "javascript:alert(1)" }));
    expect(bad.url.startsWith("http")).toBe(true);
  });

  it("DEMO static QR: reusable, never expires, each scan is its own bill", async () => {
    const c = await ok(call(env.app, S, "POST", "/v1/counter/claims", { outletId: S.outletId, static: true }));
    expect(c.static).toBe(true);
    expect(c.expiresAt).toBeNull();
    const token = tokenOf(c.url);
    const info = await ok(call(env.app, null, "GET", `/v1/public/claim/${token}`));
    expect(info).toMatchObject({ static: true, expired: false, used: false, totalPaise: 15000 }); // café minimum bill
    const a = await ok(claim(token, { phone: phone(), acceptRewardsMessages: true }));
    const b = await ok(claim(token, { phone: phone(), acceptRewardsMessages: true }));
    expect(a.earned).toBe(1);
    expect(b.earned).toBe(1);
    expect(b.alreadyClaimed).toBe(false);
  });

  it("shows the guest what they're collecting", async () => {
    const c = await newClaim();
    const info = await ok(call(env.app, null, "GET", `/v1/public/claim/${c.token}`));
    expect(info).toMatchObject({ totalPaise: 25000, unit: "stamps", stampsPerVisit: 1, expired: false, used: false });
  });

  it("a first-time guest must consent, then gets the stamp; the counter sees it", async () => {
    const c = await newClaim();
    const p = phone();
    const noConsent = await claim(c.token, { phone: p });
    expect(noConsent.statusCode).toBe(422);
    expect(noConsent.json().error.code).toBe("consent_required");

    const r = await ok(claim(c.token, { phone: p, name: "Asha", acceptRewardsMessages: true, marketing: false }));
    expect(r.earned).toBe(1);
    expect(r.bonus).toBe(1); // stamp card template: +1 welcome stamp
    expect(r.balance).toBe(2);
    expect(r.walletUrl).toContain("/w/");

    const status = await ok(call(env.app, S, "GET", `/v1/counter/claims/${c.nonce}?outletId=${S.outletId}`));
    expect(status).toMatchObject({ claimed: true, guestName: "Asha" });
    expect(status.earned).toBeGreaterThanOrEqual(1);
  });

  it("is single-use: nobody else can reuse the QR, and the same guest can't double-collect", async () => {
    const c = await newClaim();
    const p = phone();
    await ok(claim(c.token, { phone: p, acceptRewardsMessages: true }));
    const other = await claim(c.token, { phone: phone(), acceptRewardsMessages: true });
    expect(other.statusCode).toBe(409);
    const again = await ok(claim(c.token, { phone: p }));
    expect(again.alreadyClaimed).toBe(true);
    expect(again.earned).toBe(0);
  });

  it("a returning guest needs no re-consent; a 2nd visit within minutes is held by the fraud rule", async () => {
    const p = phone();
    await ok(claim((await newClaim()).token, { phone: p, acceptRewardsMessages: true }));
    const r = await ok(claim((await newClaim()).token, { phone: p }));
    expect(r.held).toBeTruthy(); // duplicateWindowSeconds: staff review it under Bills
    expect(r.earned).toBe(0);
    expect(r.balance).toBe(2);
  });

  it("rejects expired and tampered codes", async () => {
    const c = await newClaim();
    const parsed = parseClaim("test-secret", c.token);
    const expired = signClaim("test-secret", { ...parsed, expiresAt: Date.now() - 1000 });
    const e = await claim(expired, { phone: phone(), acceptRewardsMessages: true });
    expect(e.statusCode).toBe(410);
    const forged = signClaim("not-the-secret", { ...parsed, totalPaise: 999900 });
    expect((await claim(forged, { phone: phone(), acceptRewardsMessages: true })).statusCode).toBe(404);
  });

  it("every generated code parses (no separator collisions), 200 in a row", async () => {
    for (let i = 0; i < 200; i++) {
      const c = await newClaim(15000 + i);
      expect(parseClaim("test-secret", c.token)).toMatchObject({ totalPaise: 15000 + i, nonce: c.nonce, outletId: S.outletId });
    }
  });

  it("only signed-in staff can create codes", async () => {
    const r = await call(env.app, null, "POST", "/v1/counter/claims", { outletId: S.outletId, totalPaise: 25000 });
    expect(r.statusCode).toBe(401);
  });
});
