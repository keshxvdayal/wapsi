import type { Tx } from "@wapsi/db";
import { summariseLiability, type ProgramRules } from "@wapsi/loyalty-engine";
import { microToPaise } from "@wapsi/messaging";

/** Owner dashboard. Every number comes with a one-line plain-language explanation. */
export async function dashboardSummary(tx: Tx, days = 30) {
  const g = await tx.query<{ total: number; active: number; new_guests: number; repeaters: number; visited: number }>(
    `select count(*)::int as total,
            count(*) filter (where last_visit_at > now() - interval '90 days')::int as active,
            count(*) filter (where first_seen_at > now() - make_interval(days => $1))::int as new_guests,
            count(*) filter (where visit_count >= 2)::int as repeaters,
            count(*) filter (where visit_count >= 1)::int as visited
       from guests where erased_at is null`,
    [days],
  );
  const b = await tx.query<{ bills: number; revenue: number; loyalty_revenue: number; returning_bills: number }>(
    `select count(*)::int as bills, coalesce(sum(total_paise),0)::bigint as revenue,
            coalesce(sum(total_paise) filter (where guest_id is not null),0)::bigint as loyalty_revenue,
            count(*) filter (where guest_id is not null and exists (
              select 1 from bills p where p.guest_id = bills.guest_id and p.billed_at < bills.billed_at and p.status = 'paid'))::int as returning_bills
       from bills where status = 'paid' and billed_at > now() - make_interval(days => $1)`,
    [days],
  );
  const msg = await tx.query<{ spent: number; cap: number }>("select month_spent_micro as spent, monthly_cap_micro as cap from messaging_settings");
  const G = g.rows[0]!;
  const B = b.rows[0]!;
  const pct = (n: number, d: number) => (d > 0 ? Math.round((n * 1000) / d) / 10 : 0);
  const repeatRate = pct(G.repeaters, G.visited);
  const loyaltyShare = pct(B.loyalty_revenue, B.revenue);
  return {
    periodDays: days,
    metrics: [
      { key: "active_guests", value: G.active, explain: "Guests who visited in the last 90 days." },
      { key: "new_guests", value: G.new_guests, explain: `Guests who joined in the last ${days} days.` },
      { key: "repeat_rate", value: repeatRate, unit: "%", explain: "Of guests who visited at least once, the share who came back at least once more." },
      { key: "returning_bills", value: B.returning_bills, explain: `Bills in the last ${days} days from guests who had visited before.` },
      { key: "revenue", value: B.revenue, unit: "paise", explain: `Total of paid bills recorded in the last ${days} days.` },
      { key: "loyalty_share", value: loyaltyShare, unit: "%", explain: "Share of that revenue from bills linked to a loyalty member." },
      { key: "message_spend", value: microToPaise(msg.rows[0]?.spent ?? 0), unit: "paise", explain: "WhatsApp spend this month (before GST), at Meta's rate with no markup." },
      { key: "message_budget", value: microToPaise(msg.rows[0]?.cap ?? 0), unit: "paise", explain: "Your monthly message budget. Sending stops when it's reached." },
    ],
    totals: { guests: G.total, bills: B.bills },
  };
}

export async function liabilityReport(tx: Tx) {
  const programs = await tx.query<{ id: string; name: string; rules: ProgramRules }>(
    `select p.id, p.name, v.rules from loyalty_programs p
       join lateral (select rules from program_versions where program_id = p.id order by version desc limit 1) v on true
      where p.status <> 'draft'`,
  );
  const out = [];
  for (const p of programs.rows) {
    const bal = await tx.query<{ outstanding: number; issued: number; redeemed: number }>(
      `select coalesce(sum(balance) filter (where owner_type = 'guest'), 0)::bigint as outstanding,
              coalesce(-sum(balance) filter (where system_kind = 'issued'), 0)::bigint as issued,
              coalesce(sum(balance) filter (where system_kind = 'redeemed'), 0)::bigint as redeemed
         from ledger_accounts where program_id = $1`,
      [p.id],
    );
    const soon = await tx.query<{ units: number }>(
      `select coalesce(sum(units), 0)::bigint as units from ledger_transactions
        where program_id = $1 and kind in ('earn','bonus') and expires_at between now() and now() + interval '30 days'
          and not exists (select 1 from ledger_transactions r where r.reverses_txn_id = ledger_transactions.id)`,
      [p.id],
    );
    const rev = await tx.query<{ revenue: number }>(
      `select coalesce(sum(b.total_paise),0)::bigint as revenue from bills b join outlets o on o.id = b.outlet_id
         join loyalty_programs lp on lp.brand_id = o.brand_id where lp.id = $1 and b.status = 'paid'`,
      [p.id],
    );
    const B = bal.rows[0]!;
    const summary = summariseLiability({
      outstandingUnits: B.outstanding,
      unitValuePaise: p.rules.redemption.unitValuePaise,
      issuedUnits: B.issued,
      redeemedUnits: B.redeemed,
      expiringSoonUnits: Math.min(soon.rows[0]!.units, B.outstanding),
      revenuePaise: rev.rows[0]!.revenue,
      costWarningBps: p.rules.costWarningBps,
    });
    out.push({
      programId: p.id,
      name: p.name,
      kind: p.rules.kind,
      outstandingUnits: B.outstanding,
      issuedUnits: B.issued,
      redeemedUnits: B.redeemed,
      ...summary,
      expiringSoonNote: "Upper bound: units earned that expire in the next 30 days, before subtracting any already spent.",
      outstandingNote:
        p.rules.kind === "stamp_card"
          ? "Stamp value assumes every stamp becomes part of a reward; actual cost is lower when cards aren't completed."
          : "What you'd owe if every guest redeemed their full balance today.",
    });
  }
  return out;
}
