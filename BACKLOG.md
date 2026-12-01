# Backlog and status

Status as of 1 Dec 2026 (0.3.0). ✅ done and tested · 🟡 partly done (see note) · ⬜ not started.

## Phase 1 acceptance criteria (Section 14)

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Owner signs up, creates outlet, builds program from template, live in < 10 min | 🟡 | Flow built (`/login` → `/onboarding` → live). The wizard records elapsed minutes. **Not yet timed with a real owner, and no Playwright test yet.** |
| 2 | Cashier enrols guest + records bill < 10 s; points credited exactly once on repeat | ✅ | Counter PWA flow is one screen. `loyalty-flow.test.ts`: replay and 10 concurrent identical requests credit once. |
| 3 | OTP redemption; refund reverses points; no negative balances under concurrency | ✅ | `loyalty-flow.test.ts` (OTP attempts, 6 concurrent confirms → 1 succeeds, refund with write-off). Property tests in the engine. |
| 4 | Petpooja-style webhook and CSV both create guests and credit idempotently | ✅* | `ingest.test.ts`. *The Petpooja payload shape is assumed (ADR-010) and the adapter is behind a feature flag until official docs arrive. |
| 5 | Campaign shows estimated cost, stops at budget cap, reconciles delivery | ✅ | `campaigns.test.ts`: estimate incl. GST, hard stop at exactly 20 messages, refund on `billable:false`, monotonic statuses. |
| 6 | One-click export of all guest and ledger data on Free | ✅ | `billing-export-public.test.ts`. |
| 7 | Tenant isolation through API, queries and exports | ✅ | `tenant-isolation.test.ts` walks every RLS table, plus API, export and composite-FK checks. |
| 8 | Pricing page, plan limits, billing flows end to end with GST invoices | 🟡 | Plans in DB, entitlements enforced (402), plan change with proration, CGST/SGST vs IGST invoices, pricing page and calculator. **Razorpay payment collection isn't wired to live checkout** (webhook signature verification only). No invoice PDF yet. Downgrade credits are calculated but not yet carried to the next invoice. |
| 9 | p95 bill ingestion < 300 ms at design target | ✅ (local) | Laptop: p95 99 ms at 10 concurrent / 407 rps; 284 ms at 50 concurrent / 529 rps. Must be re-run on staging with `infra/k6/bills.js`. |

## Phase 0: foundations
- ✅ Monorepo (pnpm + Turborepo), strict TS, shared packages
- ✅ Postgres schema, RLS, roles, migrations, seed; isolation tests
- ✅ Auth (email/phone OTP, sessions, API keys), RBAC with outlet scoping
- ✅ Plans/entitlements as data; feature flags table + lookup
- ✅ Structured logs, request ids, `/healthz` `/readyz` `/metrics`; OpenAPI at `/docs`
- ✅ CI workflow (typecheck, test with Postgres + Redis services, build, audit). *Written but not yet run on GitHub.*
- ✅ Dockerfiles, docker-compose for local dependencies
- ⬜ Terraform, environments, preview deployments (blocked: hosting choice, Q2)
- ⬜ OpenTelemetry export, Sentry, alerting, public status page (blocked: Q2)
- ⬜ Backups and restore drill (blocked: Q2)
- ⬜ Google sign-in, optional owner 2FA
- ⬜ Production OTP delivery (email/SMS provider; WhatsApp authentication rate card not seeded)
- ⬜ Super-admin back-office (tenant search, consent-gated impersonation, rate-card editor UI). Rate cards are editable only via SQL today.

## Phase 1 remaining work
- ⬜ Playwright E2E for onboarding, counter and campaign approval; timed onboarding test
- ⬜ Meta Embedded Signup front-end (FB SDK) and live verification. Server exchange is written but untested against Meta (Q4).
- ⬜ Meta template status webhooks (`message_template_status_update`) → approve/reject
- ⬜ Reconcile job against Meta billing exports (status-level reconciliation is done)
- ⬜ Requeue of retryable provider failures (currently marked failed and refunded)
- ⬜ Petpooja: obtain partner docs, replace FIELD_MAP, sandbox fixtures, remove flag (Q3)
- ⬜ XLSX upload (CSV supported; Excel users "Save As CSV")
- ⬜ Async export to object storage for very large tenants (current export is in-memory)
- ⬜ Hindi UI coverage beyond navigation, counter, campaign and wallet strings
- ⬜ Invoice PDF, credit notes for downgrades, dunning, pause
- ⬜ Partition `message_events` / `bills` by month before 10M rows
- ⬜ Legal review of consent notice (`CONSENT_NOTICE_VERSION` is a placeholder) and DPDP roles (Q6)

## Phase 2 (pulled forward in 0.2.0)
- ✅ Guest segments (RFM view with `security_invoker`, so RLS applies), segment filters on guests and campaign audiences
- ✅ Feedback: QR form, tags, low-score alerts (outbox `feedback.negative`), resolve workflow, review link offered to **every** guest
- ✅ Referrals: codes, invite links in the wallet, monthly cap per referrer, self-referral blocked, both sides rewarded once on first qualifying bill
- ✅ Multi-outlet comparison, staff leaderboard (bills captured, sign-ups, consent rate), busy-hours heatmap, cohorts, top items
- ✅ Held-bill review (release credits once, reject keeps it uncredited; audited)
- ✅ Outlet management: review link, printable QR table tents (join + feedback)
- ✅ Prepaid memberships (0.3.0), offers/coupons, rewards catalogue, approval-first assistant with optional AI summary
- 🟡 Razorpay Checkout and Meta Embedded Signup: code complete and unit/integration tested against mocks, **not yet run against live Razorpay or Meta** (needs your keys)
- ⬜ Public outbound webhooks, Restroworks/Rista adapters, Hindi coverage of every screen

## Phase 3
Not started: aggregator-guest capture, partner/agency program, integration marketplace, churn scoring.
