# Demo script (Phase 1, ~12 minutes)

Setup: `pnpm db:setup && pnpm db:migrate && pnpm db:seed`, then `pnpm dev`. Use a fresh email for part A; part B uses the seeded DEMO tenant (`pnpm --filter @wapsi/api seed:demo`). All demo numbers are synthetic. Never present them as customer results.

**A. New owner to live program (target < 10 min)**
1. http://localhost:3000/login → enter an email → the dev code appears on screen → sign in.
2. Onboarding: name "Masala Corner", Bengaluru, Karnataka → Continue.
3. Pick "Quick service: points on spend". Point out the live simulator ("₹800 bill earns 80 points; next reward in 1 visit"), the WhatsApp preview and the wallet preview.
4. Change the earn rate to 30 points per ₹100. Show the red "above your limit" cost warning, then change it back. Click **Go live**. The dashboard shows how many minutes setup took.

**B. Counter (target < 10 s per guest)**
5. Open `/counter`. Type a 10-digit mobile number, enter 800 and tap **Record bill**. It shows "+80 (+50 bonus)".
6. Each bill carries one idempotency key until it succeeds, so a double tap or a retry after a dropped connection credits once (proven in `loyalty-flow.test.ts`). Enter the same number again to see the member lookup and balance.
7. Use rewards: enter the bill amount, 100 points, **Send code** → enter the dev code → applied.

**C. Data you own**
8. Settings → **Download all data**: a ZIP of CSVs on the Free plan. Show `guests.csv` and `ledger_entries.csv`.
9. Guests → open a guest → **Download their data** / **Erase personal data**.

**D. Messaging with proof (sign in as demo@wapsi.example)**
10. Messages: the seeded "Win back" campaign report. Point out *Extra revenue caused* (from the test group) next to *Revenue from messaged guests*, labelled as not impact.
11. New message → "Guests who haven't visited in 30+ days" → the cost panel shows messages × Meta rate + GST, test group, no-consent and STOP counts, and budget left. Lower the budget in Settings and show the "will stop early" warning. **Nothing sends until Approve.**

**E. Growth features (demo tenant)**
12. Segments: "At risk" and "Can't lose" cards → **Message** opens a campaign pre-targeted at that group.
13. Feedback: the "Needs a reply" inbox → **Mark handled**. Open a feedback QR from Settings → Restaurant & outlets and submit 2 stars: the Google review link is still offered (no review gating).
14. Bills → **On hold**: release the suspicious duplicate and watch points credit exactly once.
15. Referrals: settings and top referrers; open a guest's wallet link to see **Share my invite**.
16. Insights: busy hours, cohorts, top items, outlets side by side, staff leaderboard.

**F. Public site** (http://localhost:3001)
17. Pricing: plans come from the database, with message rates and their source shown. Use the total-cost calculator to show messages as the larger share of cost. Then the free tools.
