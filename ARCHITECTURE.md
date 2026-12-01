# Architecture

Modular monolith (ADR-001): one API process and one worker process built from the same code, Postgres as the source of truth, Redis for queues and schedules.

```
 POS (webhook/API) ─┐                        ┌─> Meta WhatsApp Cloud API (owner's own WABA)
 CSV upload ────────┤                        │
 Counter PWA ───────┼──> Fastify API (/v1) ──┼─> Postgres (RLS per tenant, append-only ledger)
 Owner dashboard ───┤        │   ▲           │
 Guest wallet / QR ─┘        │   │ status    └─> Redis (BullMQ: campaign-dispatch, scheduled)
                             ▼   │ webhooks             │
                        outbox table              Worker: dispatch · journeys · expiry
```

## Request path
1. `onRequest` resolves auth: a session cookie (sha256 lookup) or an outlet API key `wk_<prefix>_<secret>`.
2. Rate limit (preHandler), keyed per tenant when signed in and per IP otherwise.
3. The route validates input with TypeBox (the same schemas produce OpenAPI), then `tenantCtx(req, permission)` checks the role.
4. `withTenant(db, tenantId, fn)`: transaction, `SET LOCAL ROLE wapsi_app`, `app.tenant_id`. RLS restricts every query.
5. Domain modules (`services/api/src/modules/*`) call the pure packages for decisions and write rows.

## Money and points
- `ingestBill`: upsert the guest (phone hash), insert the bill (unique per outlet/source/external_id), pick the program version in force, run fraud checks, compute the tier, compute the earn, then `postTransaction`.
- `postTransaction`: claim the idempotency key, lock accounts in id order, check guest balances, update balances, insert entries. A deferred trigger checks that each transaction sums to 0, and a CHECK constraint keeps guest balances from going negative.
- Refund: reverse the earn once (unique `reverses_txn_id`). Points the guest already spent go to `writeoff`.
- Redemption: request (rules check, OTP hash with 5-minute expiry), then confirm (attempt limit, post `redeem:<id>`).

## Messaging
- Estimate: audience SQL → latest consent per guest → suppression (opt-out, consent, frequency cap) → holdout hash → rate card in force → cost incl. GST → budget headroom.
- Approve: freeze recipients (treated / holdout / suppressed) and enqueue the campaign.
- Dispatch batch: lock campaign → quiet-hours check → lock `messaging_settings` → reserve `k = affordable` (wallet charges) → send outside the transaction → record results, refunding failures → on hitting the cap, `stopped_budget`.
- Webhooks: monotonic status updates. `failed` or `billable:false` refunds the charge (idempotent). STOP and START change consent immediately.
- Report: intention-to-treat comparison over the attribution window, with a two-proportion z-test, a plain-language confidence label, and attributed and incremental revenue reported separately.

## Data model
See `packages/db/migrations/0001_core.sql`. Global tables: plans, rate_cards, users, sessions, otp_challenges, invoice_counters, feature_flags. Every other table carries `tenant_id` with RLS. `message_events` and `bills` are the first partitioning candidates (BACKLOG).

## Frontends
- `apps/web`: client components calling `/api/*`, which is rewritten to the API so the cookie stays first-party. The rule editor runs `@wapsi/loyalty-engine` in the browser, so the simulator matches the server exactly.
- `apps/site`: static/ISR pages. Pricing and rates are fetched from the public API (data, not code). Calculators use the same pure packages.
