# Assumptions and open questions

Everything here is a starting point. Change it and the code follows; none of these values are hardcoded in application logic.

## Assumptions

| # | Assumption | Where it lives |
|---|---|---|
| A1 | Working product name **"Wapsi"** (Hindi: "return"). Placeholder only; check trademark before use. | `packages/config/src/brand.ts` |
| A2 | Domain placeholder `wapsi.example`. | `packages/config`, `.env.example` |
| A3 | Launch segment: **single-outlet cafés and QSRs first**, with the Organization → Brand → Outlet model in place so chains work without migration. | onboarding defaults |
| A4 | Market India: INR, IST display, UTC storage, +91 default country code, English + Hindi. | `packages/i18n`, `packages/config` |
| A5 | Plans (per outlet / month, ex-GST): Free ₹0 (1 outlet, 500 active guests, basic loyalty, full export), Core ₹1,699, Growth ₹3,199, Chains custom. Annual = 10× monthly ("two months free"). | `plans` table seed |
| A6 | WhatsApp rates seeded from the brief: marketing ₹0.8631, utility ₹0.115 per message, India, ex-GST, GST 18%. **Unverified**, labelled as such in the seed `source` column. Authentication/service categories are intentionally **not** seeded, so the engine refuses to estimate them rather than assume zero. | `rate_cards` seed |
| A7 | No markup on WhatsApp messages: the message wallet charges the rate-card price. | cost engine |
| A8 | Default holdout 10%, attribution window 14 days, win-back at 30/60/90 days, quiet hours 21:00–09:00 IST, frequency cap 2 marketing messages per guest per 7 days. | `messaging_settings` defaults |
| A9 | Supplier GST state for invoices: Karnataka (29). Intra-state → CGST 9% + SGST 9%; otherwise IGST 18%. | `BILLING_SUPPLIER_STATE` env |
| A10 | Petpooja webhook payload shape is **assumed** (see ADR-010) until partner docs are obtained. | `packages/pos-adapters/src/petpooja.ts` |
| A11 | Velocity limit: max 5 bills per guest per outlet per hour before bills are held for review. Duplicate-bill window: same guest + same amount within 120 s. | program rules `fraud` block |
| A12 | Free plan active-guest cap counts guests with a visit in the last 90 days. | entitlements |
| A13 | Design targets: 5,000 outlets, 5M guests, 500k bills/day peak, p95 ingest < 300 ms. | load tests |

## Open questions (business decisions I can't make)

1. **Q1 Name, domain, brand voice.** Section 0 is unfilled.
2. **Q2 Hosting** (AWS / GCP / managed). Blocks Terraform, secrets manager, OTel backend, Sentry, status page and preview deployments.
3. **Q3 Petpooja partnership.** Do we have (or can we apply for) official partner/marketplace API access? The adapter can't go live without their docs.
4. **Q4 Meta Business / Tech Provider status.** Embedded Signup needs a Meta app approved as a Tech Provider and a BSP decision (direct Cloud API vs. a partner). Code targets the Cloud API directly.
5. **Q5 Razorpay account** and GSTIN for invoices; supplier legal entity and state.
6. **Q6 DPDP Act.** Legal review of our role (likely data processor for guest data, fiduciary for owner data), notice wording, and breach process. The consent notice text in the seed is a placeholder.
7. **Q7 Refund window** length and whether to launch the optional ROI-guarantee flag.
8. **Q8 Free-tier caps.** Is 500 active guests the right lever, or should it be messages/month?
