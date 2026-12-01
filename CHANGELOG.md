# Changelog

## 0.3.0 (premium redesign, commerce, assistant, integrations), 1 December 2026

**Redesigned:** a bold, premium look across both apps. Dark green sidebar, gradient hero panels, mesh backgrounds, gradient buttons, larger cards with motion, pill tabs, and a marketing site with real product screenshots in device frames.

**Added**
- Offers and coupons: codes with % off, ₹ off or a free item; minimum bill, per-guest and total limits and end dates enforced at the counter; usage and discount reporting.
- Rewards catalogue: named rewards (e.g. a free coffee for 120 points) redeemed at the counter with the guest's OTP.
- Prepaid memberships: plans with a discount and a points multiplier, sold at the counter (UPI, cash or card); renewals extend from the current end date; members earn faster automatically.
- Assistant: suggestions computed from the restaurant's own data, each with cost, expected return and the basis; approving only creates drafts or turns on settings. Optional AI weekly summary (Claude, `claude-opus-5-5`, aggregate numbers only, with server-side refusal fallback enabled).
- Razorpay Checkout: server-side orders, browser checkout and verified payment signatures before a plan changes; test mode without keys.
- Meta WhatsApp Embedded Signup in the browser (needs Meta app ID, secret and Embedded Signup config ID).

**Fixed:** dev and production Next.js builds now use separate folders (a build had wiped the dev server's CSS, leaving the site unstyled); demo guests now have distinct names; the membership active-member count no longer counts future renewals.

## 0.2.0 (product redesign + growth features), 1 December 2026

**Redesigned** every screen: a new design system (Geist type, icons, KPI cards with period-over-period change, SVG charts, tabs, modals, toasts, skeletons), a sidebar app shell with alerts and mobile bottom navigation, and rebuilt overview, guests, guest profile, campaigns (3-step builder with phone preview and live cost), campaign proof report, program builder, bills, settings, counter, guest wallet, join, login, onboarding and the marketing site.

**Added**
- Analytics: KPIs vs previous period, daily revenue and visits, busy-hours heatmap, monthly cohort retention, visit frequency, top items, outlet comparison, staff leaderboard, live activity feed.
- Guest segments (Champions, Loyal, New, Promising, Needs attention, At risk, Can't lose, Hibernating, Lost) with one-click campaigns.
- Feedback and reviews: QR feedback form, unhappy-guest inbox and resolve flow, rating trends and tags.
- Referrals with fraud caps and a top-referrers board; invite sharing from the guest wallet.
- Held-bill review queue; printable QR table cards; outlet editing with Google review link.
- Realistic demo dataset (2 outlets, 520 guests, ~3,200 bills, menu items, staff, feedback, referrals, a measured campaign), clearly labelled DEMO.
- `scripts/shots.mjs` visual QA (headless Chrome screenshots, desktop + mobile).

**Fixed:** guest first-seen date now follows their earliest bill; activity shows visit time, not processing time; rate limits are per tenant and configurable; template-name check exceeded Postgres regex limits.

## 0.1.0 (Phase 0 + Phase 1 core), 1 December 2026

Release note: the first runnable build of the platform, local and CI-ready, not yet deployed (hosting undecided).

**Added**
- Loyalty engine: points on spend, per visit, stamp card, cashback; tiers; exclusions; bonuses; expiry; redemption rules; 7 restaurant templates; live simulator; liability summary; fraud checks; property-tested double-entry ledger.
- API: OTP auth, orgs/brands/outlets, roles, guests with consent and erasure, idempotent bill ingestion (counter, API, signed POS webhook, CSV), OTP redemption, refunds with reversal, manual adjustments, versioned programs.
- Messaging: template manager with category check, campaigns with pre-send cost estimate, monthly hard budget cap, deterministic holdout, quiet hours, frequency caps, STOP handling, delivery reconciliation, lift report; welcome, birthday and win-back journeys; demo sandbox provider; Meta Cloud API provider.
- Billing: plans and entitlements as data, plan changes with proration, GST invoices (CGST/SGST/IGST), GSTIN validation.
- Free full-data export on every plan; per-guest export.
- Web: onboarding wizard, dashboard, program builder, guests, campaigns, settings, counter PWA (offline queue), guest wallet, QR join. English/Hindi toggle.
- Site: home, pricing with total-cost calculator, WhatsApp cost, loyalty simulator and aggregator true-cost tools, API docs, changelog.
- Tooling: migrations, demo seed, load test, k6 script, OpenAPI export, Dockerfiles, CI.

**Known limitations:** see BACKLOG.md.
