# Project context for coding agents

Restaurant loyalty & growth platform (codename **Wapsi**). India first. Multi-tenant SaaS on top of any POS.
Read DECISIONS.md, ASSUMPTIONS.md, ARCHITECTURE.md and BACKLOG.md before changing anything.

## Positioning (do not drift)
Honest ROI (holdout-based lift), owner-owned data and WhatsApp number, transparent pricing incl. message costs. AI is a feature, never the headline. Depth in loyalty builder + measurement + cost control over breadth.

## Non-negotiables
- Tenant isolation at the DB (RLS, `withTenant`). Every tenant table has `tenant_id`. Add an isolation test for every new table.
- Money: integer paise; message costs: integer micro-INR. No floats in storage.
- Ledger is append-only double-entry. Never update/delete entries; reverse them. Idempotency key on every posting, send and ingest.
- Plans, rate cards, rules, entitlements are DATA. Never hardcode prices or rates.
- Never message without recorded consent; honour STOP immediately; quiet hours; frequency caps; budget hard stop.
- Never label attributed revenue as impact. Show incremental (holdout) revenue separately.
- Free data export on every plan. Downgrades never delete data.
- No scraping of any POS. Official/documented APIs only.
- No tokens in localStorage, no secrets in repo, no plaintext phone numbers at rest.
- No AI-generated message is sent without explicit owner approval.
- Marketing copy lists only shipped features; label beta/coming soon. No fake stats or testimonials.
- Don't build POS, call receptionist, Instagram autoposter or ordering site in Phases 1–2.

## Conventions
- TypeScript strict, ESM, pnpm workspaces, Turborepo. Conventional commits. Small PRs; CI must pass.
- Pure logic goes in `packages/*` with unit/property tests; I/O lives in `services/*`.
- Engine + ledger coverage target > 90%.
- Store UTC, display IST. All user-facing strings through `packages/i18n` (en, hi).
- Log decisions in DECISIONS.md, assumptions in ASSUMPTIONS.md.

## Commands
- `pnpm install`, `pnpm db:setup && pnpm db:migrate && pnpm db:seed`
- `pnpm test` (needs Postgres + Redis; see README), `pnpm typecheck`
- `pnpm dev` runs api :4000, web :3000, site :3001, workers
