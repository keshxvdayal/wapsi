/**
 * SYSTEM QUERIES: the only code that runs as the owner role, outside tenant RLS (ADR-002).
 * Every function here is either global data (users, sessions, plans, rate cards) or a lookup
 * that *establishes* which tenant a request belongs to. Keep this file small and reviewed.
 */
import type { Db, Tx } from "@wapsi/db";
import { withSystem } from "@wapsi/db";

export interface SessionRow {
  session_id: string;
  user_id: string;
  tenant_id: string | null;
  role: string | null;
  outlet_id: string | null;
  is_staff_admin: boolean;
}

export async function findSession(db: Db, tokenHash: string): Promise<SessionRow | null> {
  const r = await db.query<SessionRow>(
    `select s.id as session_id, s.user_id, s.tenant_id, m.role, m.outlet_id, u.is_staff_admin
       from sessions s
       join users u on u.id = s.user_id
       left join memberships m on m.user_id = s.user_id and m.tenant_id = s.tenant_id
      where s.token_hash = $1 and s.revoked_at is null and s.expires_at > now()`,
    [tokenHash],
  );
  return r.rows[0] ?? null;
}

export async function findApiKey(db: Db, prefix: string) {
  const r = await db.query<{ id: string; tenant_id: string; outlet_id: string; key_hash: string }>(
    "select id, tenant_id, outlet_id, key_hash from api_keys where prefix = $1 and revoked_at is null",
    [prefix],
  );
  if (r.rows[0]) await db.query("update api_keys set last_used_at = now() where id = $1", [r.rows[0].id]);
  return r.rows[0] ?? null;
}

export async function findIntegration(db: Db, integrationId: string) {
  const r = await db.query<{ id: string; tenant_id: string; outlet_id: string; source: string; secret_enc: string; status: string }>(
    "select id, tenant_id, outlet_id, source, secret_enc, status from integrations where id = $1",
    [integrationId],
  );
  return r.rows[0] ?? null;
}

export async function recordIntegrationError(db: Db, integrationId: string, message: string) {
  await db.query("update integrations set error_count = error_count + 1, last_error = $2, last_error_at = now() where id = $1", [
    integrationId,
    message.slice(0, 500),
  ]);
}

export async function findWhatsappAccountByPhoneNumberId(db: Db, phoneNumberId: string) {
  const r = await db.query<{ id: string; tenant_id: string }>(
    "select id, tenant_id from whatsapp_accounts where phone_number_id = $1 and status = 'connected'",
    [phoneNumberId],
  );
  return r.rows[0] ?? null;
}

/** Resolve a provider message id to its tenant (status webhooks carry no tenant). */
export async function findTenantForMessage(db: Db, providerMessageId: string): Promise<string | null> {
  const r = await db.query<{ tenant_id: string }>(
    `select tenant_id from campaign_recipients where provider_message_id = $1
     union all select tenant_id from journey_runs where provider_message_id = $1
     limit 1`,
    [providerMessageId],
  );
  return r.rows[0]?.tenant_id ?? null;
}

export async function upsertUser(tx: Tx, input: { email?: string | null; phoneHash?: string | null; phoneEnc?: string | null }) {
  if (input.email) {
    const r = await tx.query<{ id: string; name: string; locale: string }>(
      `insert into users (email) values ($1) on conflict (email) do update set email = excluded.email returning id, name, locale`,
      [input.email],
    );
    return r.rows[0]!;
  }
  const r = await tx.query<{ id: string; name: string; locale: string }>(
    `insert into users (phone_hash, phone_enc) values ($1, $2) on conflict (phone_hash) do update set phone_hash = excluded.phone_hash returning id, name, locale`,
    [input.phoneHash, input.phoneEnc],
  );
  return r.rows[0]!;
}

export async function createSession(db: Db, userId: string, tokenHash: string, tenantId: string | null, ttlDays = 30) {
  await db.query("insert into sessions (user_id, token_hash, tenant_id, expires_at) values ($1, $2, $3, now() + make_interval(days => $4))", [
    userId,
    tokenHash,
    tenantId,
    ttlDays,
  ]);
}

export async function setSessionTenant(db: Db, sessionId: string, tenantId: string) {
  await db.query("update sessions set tenant_id = $2 where id = $1", [sessionId, tenantId]);
}

export async function revokeSession(db: Db, tokenHash: string) {
  await db.query("update sessions set revoked_at = now() where token_hash = $1", [tokenHash]);
}

export async function membershipsForUser(db: Db, userId: string) {
  const r = await db.query<{ tenant_id: string; role: string; org_name: string }>(
    `select m.tenant_id, m.role, o.name as org_name from memberships m join organizations o on o.id = m.tenant_id
      where m.user_id = $1 and o.deleted_at is null order by m.created_at`,
    [userId],
  );
  return r.rows;
}

/** Signup: creates the tenant root. Organizations can only be inserted by the owner role. */
export async function createOrganization(
  db: Db,
  input: { userId: string; name: string; brandName: string; outletName: string; city: string; stateCode: string | null; freePlanCode: string },
) {
  return withSystem(db, async (tx) => {
    const org = await tx.query<{ id: string }>("insert into organizations (name, state_code) values ($1, $2) returning id", [input.name, input.stateCode]);
    const tenantId = org.rows[0]!.id;
    const brand = await tx.query<{ id: string }>("insert into brands (tenant_id, name) values ($1, $2) returning id", [tenantId, input.brandName]);
    const outlet = await tx.query<{ id: string }>("insert into outlets (tenant_id, brand_id, name, city, state_code) values ($1,$2,$3,$4,$5) returning id", [
      tenantId,
      brand.rows[0]!.id,
      input.outletName,
      input.city,
      input.stateCode,
    ]);
    await tx.query("insert into memberships (tenant_id, user_id, role) values ($1, $2, 'owner')", [tenantId, input.userId]);
    await tx.query("insert into messaging_settings (tenant_id) values ($1)", [tenantId]);
    await tx.query(
      `insert into subscriptions (tenant_id, plan_id, status, billing_interval, current_period_start, current_period_end)
       select $1, id, 'active', 'month', now(), now() + interval '1 month' from plans where code = $2`,
      [tenantId, input.freePlanCode],
    );
    return { tenantId, brandId: brand.rows[0]!.id, outletId: outlet.rows[0]!.id };
  });
}

export async function addMembership(db: Db, tenantId: string, userId: string, role: string, outletId: string | null) {
  await db.query(
    `insert into memberships (tenant_id, user_id, role, outlet_id) values ($1,$2,$3,$4)
     on conflict (tenant_id, user_id) do update set role = excluded.role, outlet_id = excluded.outlet_id`,
    [tenantId, userId, role, outletId],
  );
}

export async function teamForTenant(db: Db, tenantId: string) {
  const r = await db.query<{ user_id: string; name: string; email: string | null; role: string; outlet_id: string | null }>(
    `select m.user_id, u.name, u.email, m.role, m.outlet_id from memberships m join users u on u.id = m.user_id where m.tenant_id = $1 order by m.created_at`,
    [tenantId],
  );
  return r.rows;
}

export async function nextInvoiceSeq(db: Db, fy: string): Promise<number> {
  const r = await db.query<{ seq: number }>(
    "insert into invoice_counters (fy, seq) values ($1, 1) on conflict (fy) do update set seq = invoice_counters.seq + 1 returning seq",
    [fy],
  );
  return r.rows[0]!.seq;
}

export async function listTenantIds(db: Db): Promise<string[]> {
  const r = await db.query<{ id: string }>("select id from organizations where deleted_at is null");
  return r.rows.map((x) => x.id);
}

export async function countRecentOtps(db: Db, targetHash: string, minutes: number): Promise<number> {
  const r = await db.query<{ n: number }>(
    "select count(*)::int as n from otp_challenges where target_hash = $1 and created_at > now() - make_interval(mins => $2)",
    [targetHash, minutes],
  );
  return r.rows[0]!.n;
}

export async function createOtp(db: Db, targetHash: string, codeHash: string) {
  await db.query("insert into otp_challenges (purpose, target_hash, code_hash, expires_at) values ('login', $1, $2, now() + interval '10 minutes')", [
    targetHash,
    codeHash,
  ]);
}

/** Atomically consume a login OTP. Increments attempts on mismatch; max 5 attempts. */
export async function consumeOtp(db: Db, targetHash: string, codeHash: string): Promise<boolean> {
  return withSystem(db, async (tx) => {
    const r = await tx.query<{ id: string; code_hash: string; attempts: number }>(
      `select id, code_hash, attempts from otp_challenges
        where target_hash = $1 and consumed_at is null and expires_at > now()
        order by created_at desc limit 1 for update`,
      [targetHash],
    );
    const row = r.rows[0];
    if (!row || row.attempts >= 5) return false;
    if (row.code_hash !== codeHash) {
      await tx.query("update otp_challenges set attempts = attempts + 1 where id = $1", [row.id]);
      return false;
    }
    await tx.query("update otp_challenges set consumed_at = now() where id = $1", [row.id]);
    return true;
  });
}

export async function activeRateCards(db: Db) {
  const r = await db.query<{
    id: string;
    country: string;
    category: string;
    rate_micro: number;
    tax_bps: number;
    effective_from: Date;
    effective_to: Date | null;
    source: string;
  }>("select * from rate_cards order by effective_from desc");
  return r.rows;
}

export async function listPublicPlans(db: Db) {
  const r = await db.query<{ code: string; name: string; description: string; monthly_paise: number; annual_paise: number; entitlements: Record<string, unknown> }>(
    "select code, name, description, monthly_paise, annual_paise, entitlements from plans where public and active order by sort",
  );
  return r.rows;
}

export async function isFlagEnabled(db: Db, key: string, tenantId: string | null): Promise<boolean> {
  const r = await db.query<{ enabled: boolean }>(
    "select enabled from feature_flags where key = $1 and (tenant_id = $2 or tenant_id is null) order by tenant_id nulls last limit 1",
    [key, tenantId],
  );
  return r.rows[0]?.enabled ?? false;
}
