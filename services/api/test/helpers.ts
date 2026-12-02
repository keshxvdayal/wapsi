import { createHash } from "node:crypto";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { createPool, type Db } from "@wapsi/db";
import { FakeProvider } from "@wapsi/messaging";
import { buildApp } from "../src/app.js";
import { loadConfig, type ApiConfig } from "../src/config.js";
import { LogNotifier, makeProviderFor, type AppDeps } from "../src/deps.js";
import { TEST_DB_URL } from "./global-setup.js";

export interface TestEnv {
  app: FastifyInstance;
  db: Db;
  deps: AppDeps;
  fake: FakeProvider;
  enqueued: { tenantId: string; campaignId: string }[];
  close: () => Promise<void>;
}

export async function makeEnv(overrides: Partial<ApiConfig> = {}): Promise<TestEnv> {
  const cfg = loadConfig({ databaseUrl: TEST_DB_URL, exposeDevOtp: true, redisUrl: null, tokenSecret: "test-secret", meta: { appId: null, appSecret: "meta-secret", graphVersion: "v23.0", verifyToken: "vt" }, ...overrides });
  const db = createPool(TEST_DB_URL, 40);
  const fake = new FakeProvider();
  const enqueued: TestEnv["enqueued"] = [];
  const deps: AppDeps = {
    db,
    cfg,
    fakeProvider: fake,
    providerFor: makeProviderFor(cfg, fake),
    notifier: new LogNotifier(() => {}, true),
    enqueueCampaign: async (tenantId, campaignId) => {
      enqueued.push({ tenantId, campaignId });
    },
  };
  const app = await buildApp(deps, { logger: process.env.TEST_LOG === "1" });
  return { app, db, deps, fake, enqueued, close: async () => { await app.close(); await db.end(); } };
}

export interface Session {
  cookie: string;
  tenantId: string;
  brandId: string;
  outletId: string;
}

let seq = 0;
export function uniq(prefix = "x") {
  return `${prefix}${Date.now().toString(36)}${(seq++).toString(36)}`;
}

/** Random valid Indian mobile, unique per call. */
export function phone(): string {
  const n = createHash("sha256").update(uniq("p")).digest().readUInt32BE(0) % 1_000_000_000;
  return `9${String(n).padStart(9, "0")}`;
}

export async function login(app: FastifyInstance, email: string): Promise<string> {
  const r1 = await app.inject({ method: "POST", url: "/v1/auth/otp/request", payload: { email } });
  if (r1.statusCode !== 200) throw new Error(`otp request failed ${r1.body}`);
  const code = r1.json().devCode as string;
  const r2 = await app.inject({ method: "POST", url: "/v1/auth/otp/verify", payload: { email, code } });
  if (r2.statusCode !== 200) throw new Error(`otp verify failed ${r2.body}`);
  const set = r2.headers["set-cookie"];
  const raw = Array.isArray(set) ? set[0]! : String(set);
  return raw.split(";")[0]!;
}

export async function signup(app: FastifyInstance, name = uniq("Cafe ")): Promise<Session> {
  const cookie = await login(app, `${uniq("owner")}@example.com`);
  const r = await app.inject({ method: "POST", url: "/v1/orgs", headers: { cookie }, payload: { name, city: "Bengaluru", stateCode: "29" } });
  if (r.statusCode !== 200) throw new Error(`signup failed ${r.body}`);
  return { cookie, ...r.json() };
}

export function call(app: FastifyInstance, s: { cookie: string } | null, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown, headers: Record<string, string> = {}): Promise<LightMyRequestResponse> {
  return app.inject({ method, url, payload: payload as object, headers: { ...(s ? { cookie: s.cookie } : {}), ...headers } });
}

export async function ok<T = any>(p: Promise<LightMyRequestResponse>, status = 200): Promise<T> {
  const r = await p;
  if (r.statusCode !== status) throw new Error(`expected ${status}, got ${r.statusCode}: ${r.body}`);
  return r.headers["content-type"]?.toString().includes("json") ? r.json() : (r.rawPayload as unknown as T);
}

/** Create and publish a program from a template; returns its id. */
export async function liveProgram(app: FastifyInstance, s: Session, templateId = "qsr", effectiveFrom?: string): Promise<string> {
  const p = await ok(call(app, s, "POST", "/v1/programs", { brandId: s.brandId, templateId }));
  await ok(call(app, s, "POST", `/v1/programs/${p.id}/publish`, effectiveFrom ? { effectiveFrom } : {}));
  return p.id;
}

export async function counterBill(app: FastifyInstance, s: Session, input: { phone?: string; totalPaise: number; key?: string; consent?: boolean; billedAt?: string; name?: string }) {
  return call(app, s, "POST", "/v1/bills", {
    outletId: s.outletId,
    phone: input.phone,
    name: input.name,
    totalPaise: input.totalPaise,
    billedAt: input.billedAt,
    consent: input.consent === undefined ? undefined : { whatsappMarketing: input.consent, whatsappTransactional: input.consent },
  }, { "idempotency-key": input.key ?? uniq("bill-key-") });
}
