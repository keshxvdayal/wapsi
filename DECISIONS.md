# Architecture Decision Records

Format: context → decision → consequences. Newest last. Status is `Accepted` unless noted.

---

## ADR-001 Modular monolith in a pnpm + Turborepo monorepo

**Context.** One small team, a product that must scale from 10 to thousands of outlets, and a lot of domain logic (ledger, rules, cost engine) that has to stay consistent across API, workers, dashboard and the public calculators.

**Decision.** A single TypeScript monorepo:

| Path | What it is |
|---|---|
| `services/api` | Fastify HTTP API (`/v1`), the modular monolith. Modules: auth, tenancy, guests, loyalty, bills/ingest, redemption, messaging, campaigns, billing, export, admin. |
| `services/api/src/worker.ts` | BullMQ workers: campaign dispatch, journeys, points expiry. Same code modules and the same container image as the API, started with a different command (`node dist/worker.js`). |
| `apps/web` | Next.js App Router: owner dashboard, staff counter PWA (`/counter`), guest wallet (`/w/[token]`). See ADR-007. |
| `apps/site` | Next.js marketing site: pricing, free tools, docs. Statically exportable. |
| `packages/loyalty-engine` | **Pure** rules + ledger math. No I/O. Property-tested. |
| `packages/messaging` | Pure cost engine, holdout assignment, lift stats, suppression, opt-out parsing, provider interface. |
| `packages/pos-adapters` | Adapter interface, normalised bill model, HMAC verification, CSV mapper, Generic and Petpooja adapters. |
| `packages/billing` | Pure GST invoice maths, proration, plan/entitlement checks. |
| `packages/db` | SQL migrations, migration runner, seed, crypto helpers for PII. |
| `packages/i18n`, `packages/ui`, `packages/sdk`, `packages/config` | Shared copy (en/hi), UI primitives, typed API client, shared config. |

Internal packages are consumed as TypeScript source (no per-package build step). `api` and `workers` are bundled with `tsup` for production.

**Consequences.** One PR can change engine + API + UI atomically. Services can be extracted later along module lines (messaging dispatch is the likely first candidate) when metrics justify it. Internal events go through a transactional **outbox** table so extraction does not change semantics.

---

## ADR-002 PostgreSQL with row-level security for tenant isolation; raw SQL migrations instead of an ORM

**Context.** Brief asks for Prisma or Drizzle. The things that matter most here are SQL-native: RLS policies, `FORCE ROW LEVEL SECURITY`, check constraints on balances, deferred constraint triggers that enforce double-entry, immutability triggers on ledger rows, and later partitioning of `message_events`/`bills`.

**Decision.** Plain, ordered `.sql` migrations in `packages/db/migrations`, applied by a ~60-line runner, accessed through `pg` with typed query helpers. Every tenant-scoped table has `tenant_id uuid not null` and a policy `tenant_id = app_tenant_id()`. Request handlers run inside `withTenant(tenantId, fn)`, which opens a transaction, runs `SET LOCAL ROLE wapsi_app` (a non-owner, `NOBYPASSRLS` role) and `SET LOCAL app.tenant_id`. A tenant context that was never set resolves to `NULL` and matches no rows (fail closed). Child tables use composite foreign keys `(tenant_id, parent_id) → parent(tenant_id, id)`, so a row can never point at another tenant's row even if application code passes a foreign id.

RLS is *enabled, not forced*: policies always apply to `wapsi_app`, while the owner role (used by migrations and the system queries below) is unaffected. We chose this over a `BYPASSRLS` role because managed Postgres offerings often don't allow creating one.

A small, explicit list of **system queries** (session lookup, API-key lookup, webhook integration lookup, guest-wallet token lookup, rate cards, plans) runs without a tenant; they live in `services/api/src/db/system.ts` so they are reviewable in one place.

**Consequences.** We lose ORM-generated types; we compensate with hand-written row types next to queries and integration tests against a real database. Revisit Drizzle if query count grows past what hand types can keep honest.

---

## ADR-003 Double-entry, append-only loyalty ledger in integer units

**Decision.**
- Points and stamps are integer units; cashback wallets are integer **paise**. No floats anywhere money or points are stored.
- Every movement is a `ledger_transaction` with ≥2 `ledger_entries` that sum to zero (enforced by a deferred constraint trigger). Guest accounts carry a `CHECK (balance >= 0)`; system contra-accounts (`issued`, `redeemed`, `expired`, `adjustment`) may go negative.
- `ledger_entries` and `ledger_transactions` reject `UPDATE`/`DELETE` via triggers. Corrections are **reversal** transactions that reference the original.
- Every posting carries an idempotency key, unique per tenant (`bill:<id>:earn`, `redeem:<redemptionId>`, `reverse:<txnId>`, `expire:<guestId>:<yyyy-mm-dd>`). Replays return the original transaction.
- Concurrency: posting locks the affected accounts with `SELECT … FOR UPDATE` in id order (no deadlocks), then updates balances. The check constraint is the final guard against negative balances.
- The same posting rules exist as pure functions in `loyalty-engine` and are property-tested with `fast-check` (balances never negative, reversals net to zero, replays idempotent, total of all accounts always zero).

---

## ADR-004 Rules, plans, rate cards and entitlements are data

**Decision.** Loyalty rules are a validated JSON document (`ProgramRules`, TypeBox schema) stored in immutable `program_versions` with an `effective_from`. Bills are evaluated against the version in force at `billed_at`. Plans/entitlements live in `plans`; WhatsApp prices in `rate_cards` (country, category, `effective_from`, micro-INR, GST bps, source note). No price, rate or rule constant exists in application code. Seeds are clearly labelled with their source and "verify before use".

---

## ADR-005 Money units

- Bills, invoices, wallets: integer **paise** (`bigint`).
- Message rates and message spend: integer **micro-INR** (1 ₹ = 1,000,000) because Meta rates have four decimal places (₹0.8631 = 863,100 µ₹). Converted to paise only for display/invoicing, with banker's rounding in one function.

---

## ADR-006 Messaging cost control is enforced at dispatch, not just estimated

**Decision.** A campaign shows a pre-send estimate (base + GST) computed from the active rate card. At dispatch, each send reserves its cost inside a transaction that locks the tenant's `messaging_settings` row and checks `month_spent + cost <= monthly_cap`. If not, the recipient is marked `skipped_budget` and the campaign moves to `stopped_budget`: a hard stop, not a warning. Provider status webhooks reconcile actual billable status; non-billable sends are refunded to the month total.

Holdout: recipients are deterministically assigned (SHA-256 of `campaignId:guestId`) so a re-run of assignment is stable. Default holdout 10% (1000 bps). Disabling it is allowed but recorded and shown as a warning on the report.

---

## ADR-007 One Next.js app for dashboard, staff counter and guest wallet (Phase 1)

**Context.** The brief lists separate `apps/dashboard`, `apps/staff`, `apps/guest`. In Phase 1 they share auth, UI kit, SDK and deploy cadence; three apps triple build time and config for no isolation benefit.

**Decision.** `apps/web` with route areas `/app/*` (owner dashboard), `/counter` (installable PWA with its own manifest and offline queue), `/w/[token]` (guest wallet, no auth, minimal JS). `apps/site` stays separate because it is public, static and SEO-driven. Split into separate apps when any area needs an independent release cadence or bundle budget; the route areas have no cross-imports to make that easy.

---

## ADR-008 Fastify + TypeBox for the API

Fastify 5 for throughput (p95 ingest < 300 ms target), first-class JSON-schema validation, and `@fastify/swagger` to emit the OpenAPI spec from the same TypeBox schemas that validate requests. TypeBox is also used by `loyalty-engine` for `ProgramRules` validation, so one schema library is used throughout.

---

## ADR-009 Identity and PII

- Guest identity = E.164 phone number. Stored as AES-256-GCM ciphertext (`phone_enc`) plus an HMAC-SHA256 lookup hash (`phone_hash`, peppered). Keys come from env/secrets manager; `PII_KEY_VERSION` allows rotation.
- Staff auth: phone/email OTP → server session; token in an `httpOnly; Secure; SameSite=Lax` cookie; only the SHA-256 of the token is stored. No tokens in `localStorage`.
- POS/partner auth: per-outlet API keys (`wk_live_<prefix>_<secret>`), stored hashed, shown once.

---

## ADR-010 POS integrations via documented APIs only

`PosAdapter` interface: `verify(headers, rawBody, secret)` + `parse(payload) → NormalizedBill[]`. Ingestion is idempotent on `(tenant, outlet, source, external_id)`. The **Petpooja adapter ships as "provisional"**: we do not have Petpooja's partner documentation, so its field mapping is isolated in one file and must be replaced from the official partner docs before enabling it for a customer. Nothing is scraped. CSV, manual entry and the counter flow guarantee any restaurant can start without an integration.

---

## ADR-011 Deferred infrastructure

Hosting is not chosen yet (Section 0 is blank). Phase 0 ships Dockerfiles, a docker-compose for local dev, GitHub Actions CI with a Postgres + Redis service, health/readiness/metrics endpoints and structured logs. **Terraform, OpenTelemetry export, Sentry, preview deployments and the status page are not built yet**; see BACKLOG.md. They are blocked on the hosting decision (open question Q2).
