# Wapsi: restaurant loyalty & growth platform

Multi-tenant SaaS: loyalty programs on top of any POS, WhatsApp messaging with hard cost control, and holdout-based proof of impact. India first (INR, IST, +91, English/Hindi).

![Overview](docs/screenshots/overview.png)

More screens in [docs/screenshots](docs/screenshots). Start with [CLAUDE.md](CLAUDE.md) (project rules), [DECISIONS.md](DECISIONS.md) (ADRs), [ASSUMPTIONS.md](ASSUMPTIONS.md) (assumptions + open questions), [ARCHITECTURE.md](ARCHITECTURE.md) and [BACKLOG.md](BACKLOG.md) (what's done, what isn't).

## Repo layout

```
apps/web            Next.js: owner dashboard (/app), staff counter PWA (/counter), guest wallet (/w/[token]), QR join (/join/[token])
apps/site           Next.js: marketing site, pricing + total-cost calculator, free tools, docs, changelog
services/api        Fastify API (/v1) + worker entry point (src/worker.ts), integration tests, scripts
packages/loyalty-engine   pure rules, earn/redeem, expiry, double-entry ledger model, simulator, templates
packages/messaging  cost engine, budget, holdout, lift stats, suppression, STOP parsing, Meta provider
packages/pos-adapters     adapter interface, generic + provisional Petpooja adapters, signed webhooks, CSV mapper
packages/billing    GST, GSTIN, invoice numbering, proration, entitlements
packages/db         SQL migrations, runner, global seed, PII crypto
packages/{ui,i18n,sdk,config}  UI kit, en/hi copy, typed client, shared config
infra/              Dockerfiles, k6 load test
docs/openapi.json   generated API spec (also served live at /docs)
```

## Local setup

Requirements: Node 22, pnpm 10, PostgreSQL 15+, Redis 7 (or `docker compose up -d` for the last two).

```bash
pnpm install
cp .env.example .env            # dev defaults work without editing
pnpm db:setup && pnpm db:migrate && pnpm db:seed
pnpm --filter @wapsi/api seed:demo   # optional: DEMO restaurant, clearly labelled
pnpm dev                         # api :4000, web :3000, site :3001
pnpm --filter @wapsi/api dev:worker  # campaign dispatch, journeys, expiry
```

Sign in at http://localhost:3000 with any email. Cashiers from the demo seed (cashier1@wapsi.example) land straight on the counter screen. In development the 6-digit code is shown on screen and in the API log. With the demo seed, use `demo@wapsi.example`.

## Tests

```bash
pnpm test        # 129 tests: engine/messaging/adapters/billing units + API integration tests on a real Postgres
pnpm typecheck
pnpm build
```

API tests recreate `wapsi_test` on each run (override with `TEST_DATABASE_URL` / `DATABASE_ADMIN_URL`).

Load test (API must be running; raise `RATE_LIMIT_PER_TENANT` for the run):

```bash
REQUESTS=5000 CONCURRENCY=50 pnpm --filter @wapsi/api exec tsx scripts/load-bills.ts
k6 run -e API_URL=... -e API_KEY=... -e OUTLET_ID=... infra/k6/bills.js   # staging
```

Measured on a laptop (Apple Silicon, single unbundled Node process, local Postgres): **50 concurrent → 529 bills/s, p95 284 ms; 10 concurrent → 407 bills/s, p95 99 ms; 0 errors.** The design target is ~6 bills/s average, about 60/s at peak.

Visual QA (needs Google Chrome; API + web running):

```bash
node scripts/shots.mjs /tmp/shots /app /app/guests /counter        # desktop + mobile PNGs
WEB_URL=http://localhost:3001 node scripts/shots.mjs /tmp/shots / /pricing
```

## Runbook

**Deploy order:** run migrations (`pnpm db:migrate` with the owner DB role) → deploy API → deploy worker → deploy web/site. Migrations are forward-only and run under an advisory lock.

**Processes:** `node dist/server.js` (API) and `node dist/worker.js` (worker) from the same image (`infra/docker/api.Dockerfile`). Web/site: `infra/docker/web.Dockerfile` with `APP=web|site`.

**Health:** `/healthz` (process), `/readyz` (database), `/metrics` (Prometheus: `http_request_duration_seconds` + Node defaults). Logs are structured JSON (pino) with request ids.

**Secrets (never in repo):** `PII_ENC_KEY` (32-byte base64; losing it makes stored phone numbers unrecoverable, so back it up separately from DB backups), `PII_HASH_PEPPER`, `TOKEN_SECRET`, Meta and Razorpay credentials. Production refuses to start with dev OTP exposure on.

**Database roles:** connect as a role that owns the tables and is a member of `wapsi_app`. Every tenant request runs `SET LOCAL ROLE wapsi_app`, so RLS applies. Only `services/api/src/db/system.ts` runs as the owner role.

**Common incidents**
- *Campaign stuck in "sending":* the worker died between reserving budget and recording sends. Recipients in `sending` were charged but may or may not have gone out. Meta status webhooks (matched by `provider_message_id`) reconcile them, and failed or non-billable sends are refunded automatically. Don't re-queue blindly.
- *Budget reached mid-campaign:* expected behaviour. The campaign becomes `stopped_budget`, and the remaining recipients are `skipped_budget`. Raise the cap and create a new campaign.
- *POS integration shows "error":* `/v1/integrations` shows the last error. Signature failures usually mean the POS uses the wrong secret or a skewed clock (5-minute window).
- *Ledger check:* `select sum(balance) from ledger_accounts` must be 0 per tenant. A deferred trigger rejects any unbalanced transaction at commit.

**Backups:** use managed Postgres PITR. Restore drills are a BACKLOG item (blocked on choosing hosting).

## Security notes
- RLS on every tenant table, composite tenant FKs, and isolation tests that walk every RLS table.
- Phone numbers encrypted (AES-256-GCM) plus a peppered HMAC lookup; masked in staff views.
- Session cookie is httpOnly/Secure/SameSite=Lax; API keys and session tokens are stored hashed.
- HMAC-signed POS webhooks with timestamp replay window; Meta and Razorpay signatures verified.
- Append-only ledger, audit log, consents and program versions (DB triggers).
- CSV export neutralises spreadsheet formulas.
- The counter's offline queue keeps unsent bills (including phone numbers) in the browser for at most 24 hours and clears them on sync. Shared counter devices should use a device lock.
