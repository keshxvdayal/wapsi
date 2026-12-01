import type { Tx } from "@wapsi/db";

/**
 * Owner analytics. All dates are bucketed in IST. Each KPI is reported with the previous
 * period of the same length so the UI can show honest up/down changes.
 */

export const SEGMENTS: Record<string, { label: string; description: string; action: string; tone: "good" | "info" | "warn" | "bad" | "neutral" }> = {
  champions: { label: "Champions", description: "Visited in the last 30 days and 6+ times this year.", action: "Thank them. A surprise reward keeps them talking about you.", tone: "good" },
  loyal: { label: "Loyal", description: "3+ visits this year and seen in the last 60 days.", action: "Invite them to refer a friend.", tone: "good" },
  new: { label: "New", description: "First visit in the last 30 days.", action: "A welcome-back offer turns a first visit into a habit.", tone: "info" },
  promising: { label: "Promising", description: "Visited recently, but not often yet.", action: "Nudge a second or third visit.", tone: "info" },
  needs_attention: { label: "Needs attention", description: "Not seen in 1–4 months and only visit occasionally.", action: "A reminder of their points can bring them back.", tone: "warn" },
  at_risk: { label: "At risk", description: "Used to come 3+ times a year, but not in the last 2–4 months.", action: "Win them back before they're gone.", tone: "warn" },
  cant_lose: { label: "Can't lose", description: "Your best regulars (6+ visits) who haven't been back in 4+ months.", action: "Reach out personally with a strong offer.", tone: "bad" },
  hibernating: { label: "Hibernating", description: "Last seen 4–8 months ago.", action: "Low-cost reminder only.", tone: "neutral" },
  lost: { label: "Lost", description: "Not seen in 8+ months.", action: "Usually not worth paid messages.", tone: "neutral" },
  no_visits: { label: "Joined, no visit yet", description: "Signed up by QR but no bill recorded yet.", action: "Remind them of their joining bonus.", tone: "info" },
};

const pctChange = (cur: number, prev: number) => (prev === 0 ? null : Math.round(((cur - prev) / prev) * 1000) / 10);

export async function overview(tx: Tx, days: number, outletId: string | null) {
  const params: unknown[] = [days];
  const outletFilter = outletId ? (params.push(outletId), `and b.outlet_id = $${params.length}`) : "";
  const k = await tx.query<{ period: "cur" | "prev"; revenue: number; bills: number; member_bills: number; member_revenue: number; visitors: number; returning: number }>(
    `select case when b.billed_at > now() - make_interval(days => $1) then 'cur' else 'prev' end as period,
            coalesce(sum(b.total_paise),0)::bigint as revenue, count(*)::int as bills,
            count(*) filter (where b.guest_id is not null)::int as member_bills,
            coalesce(sum(b.total_paise) filter (where b.guest_id is not null),0)::bigint as member_revenue,
            count(distinct b.guest_id)::int as visitors,
            count(*) filter (where b.guest_id is not null and exists (
               select 1 from bills p where p.guest_id = b.guest_id and p.status = 'paid' and p.billed_at < b.billed_at))::int as returning
       from bills b
      where b.status = 'paid' and b.billed_at > now() - make_interval(days => $1 * 2) ${outletFilter}
      group by 1`,
    params,
  );
  const newG = await tx.query<{ period: string; n: number }>(
    `select case when first_seen_at > now() - make_interval(days => $1) then 'cur' else 'prev' end as period, count(*)::int as n
       from guests where erased_at is null and first_seen_at > now() - make_interval(days => $1 * 2) group by 1`,
    [days],
  );
  const red = await tx.query<{ period: string; value: number; n: number }>(
    `select case when confirmed_at > now() - make_interval(days => $1) then 'cur' else 'prev' end as period, coalesce(sum(value_paise),0)::bigint as value, count(*)::int as n
       from redemptions where status = 'confirmed' and confirmed_at > now() - make_interval(days => $1 * 2) group by 1`,
    [days],
  );
  const fb = await tx.query<{ period: string; avg: number | null; n: number }>(
    `select case when created_at > now() - make_interval(days => $1) then 'cur' else 'prev' end as period, avg(rating)::float as avg, count(*)::int as n
       from feedback where created_at > now() - make_interval(days => $1 * 2) group by 1`,
    [days],
  );
  const get = <T extends { period: string }>(rows: T[], p: string) => rows.find((r) => r.period === p);
  const cur = get(k.rows, "cur") ?? { revenue: 0, bills: 0, member_bills: 0, member_revenue: 0, visitors: 0, returning: 0 };
  const prev = get(k.rows, "prev") ?? { revenue: 0, bills: 0, member_bills: 0, member_revenue: 0, visitors: 0, returning: 0 };
  const avgBill = (x: typeof cur) => (x.bills ? Math.round(x.revenue / x.bills) : 0);
  const share = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
  const kpi = (key: string, label: string, c: number, p: number, unit: "paise" | "count" | "%" | "rating", explain: string, invert = false) => ({
    key, label, value: c, previous: p, change: unit === "%" || unit === "rating" ? Math.round((c - p) * 10) / 10 : pctChange(c, p), unit, explain, invert,
  });
  const ng = { cur: get(newG.rows, "cur")?.n ?? 0, prev: get(newG.rows, "prev")?.n ?? 0 };
  const kpis = [
    kpi("revenue", "Revenue", cur.revenue, prev.revenue, "paise", "Total of paid bills recorded."),
    kpi("bills", "Visits", cur.bills, prev.bills, "count", "Paid bills recorded."),
    kpi("avg_bill", "Average bill", avgBill(cur), avgBill(prev), "paise", "Revenue divided by visits."),
    kpi("new_guests", "New members", ng.cur, ng.prev, "count", "Guests whose first visit or sign-up was in this period."),
    kpi("returning_share", "Returning visits", share(cur.returning, cur.member_bills), share(prev.returning, prev.member_bills), "%", "Member visits from guests who had been before."),
    kpi("member_share", "Revenue from members", share(cur.member_revenue, cur.revenue), share(prev.member_revenue, prev.revenue), "%", "Share of revenue from bills linked to a loyalty member."),
    kpi("rewards_used", "Rewards redeemed", get(red.rows, "cur")?.value ?? 0, get(red.rows, "prev")?.value ?? 0, "paise", "Value of rewards guests used at the counter."),
    kpi("rating", "Average rating", Math.round((get(fb.rows, "cur")?.avg ?? 0) * 10) / 10, Math.round((get(fb.rows, "prev")?.avg ?? 0) * 10) / 10, "rating", `From ${get(fb.rows, "cur")?.n ?? 0} feedback responses.`),
  ];

  const series = await tx.query<{ day: string; revenue: number; bills: number; member_bills: number; returning: number }>(
    `with d as (select generate_series((now() at time zone 'Asia/Kolkata')::date - ($1::int - 1), (now() at time zone 'Asia/Kolkata')::date, interval '1 day')::date as day)
     select to_char(d.day, 'YYYY-MM-DD') as day, coalesce(sum(b.total_paise),0)::bigint as revenue, count(b.id)::int as bills,
            count(b.id) filter (where b.guest_id is not null)::int as member_bills,
            count(b.id) filter (where b.guest_id is not null and exists (select 1 from bills p where p.guest_id = b.guest_id and p.status='paid' and p.billed_at < b.billed_at))::int as returning
       from d left join bills b on (b.billed_at at time zone 'Asia/Kolkata')::date = d.day and b.status = 'paid' ${outletFilter}
      group by d.day order by d.day`,
    params,
  );
  return { days, kpis, series: series.rows };
}

export async function busyHours(tx: Tx, days: number) {
  const r = await tx.query<{ dow: number; hour: number; n: number }>(
    `select extract(dow from billed_at at time zone 'Asia/Kolkata')::int as dow, extract(hour from billed_at at time zone 'Asia/Kolkata')::int as hour, count(*)::int as n
       from bills where status = 'paid' and billed_at > now() - make_interval(days => $1) group by 1, 2`,
    [days],
  );
  return r.rows;
}

export async function visitFrequency(tx: Tx) {
  const r = await tx.query<{ bucket: string; n: number }>(
    `select case when visit_count = 1 then '1' when visit_count = 2 then '2' when visit_count <= 5 then '3–5' when visit_count <= 10 then '6–10' else '11+' end as bucket, count(*)::int as n
       from guests where erased_at is null and visit_count > 0 group by 1`,
  );
  return ["1", "2", "3–5", "6–10", "11+"].map((b) => ({ bucket: b, guests: r.rows.find((x) => x.bucket === b)?.n ?? 0 }));
}

/** Monthly cohorts: of guests whose first visit was in month M, the share who visited in month M+k. */
export async function cohorts(tx: Tx, months = 6) {
  const r = await tx.query<{ cohort: string; size: number; k: number; active: number }>(
    `with c as (
       select id, date_trunc('month', first_seen_at at time zone 'Asia/Kolkata') as m from guests
        where erased_at is null and visit_count > 0 and first_seen_at > date_trunc('month', now() at time zone 'Asia/Kolkata') - make_interval(months => $1 - 1)
     ), v as (
       select distinct c.id, c.m, ((extract(year from date_trunc('month', b.billed_at at time zone 'Asia/Kolkata')) - extract(year from c.m)) * 12
                 + extract(month from date_trunc('month', b.billed_at at time zone 'Asia/Kolkata')) - extract(month from c.m))::int as k
         from c join bills b on b.guest_id = c.id and b.status = 'paid'
     )
     select to_char(c.m, 'YYYY-MM') as cohort, (select count(*) from c c2 where c2.m = c.m)::int as size, v.k, count(distinct v.id)::int as active
       from c join v on v.id = c.id and v.k >= 0 group by c.m, v.k order by c.m, v.k`,
    [months],
  );
  const byCohort = new Map<string, { cohort: string; size: number; retention: number[] }>();
  for (const row of r.rows) {
    const e = byCohort.get(row.cohort) ?? { cohort: row.cohort, size: row.size, retention: [] };
    e.retention[row.k] = row.size ? Math.round((row.active / row.size) * 1000) / 10 : 0;
    byCohort.set(row.cohort, e);
  }
  return [...byCohort.values()].map((c) => ({ ...c, retention: Array.from({ length: c.retention.length }, (_, i) => c.retention[i] ?? 0) }));
}

export async function topItems(tx: Tx, days: number) {
  const r = await tx.query<{ name: string; category: string | null; qty: number; revenue: number; guests: number }>(
    `select bi.name, max(bi.category) as category, sum(bi.quantity)::int as qty, sum(bi.amount_paise)::bigint as revenue, count(distinct b.guest_id)::int as guests
       from bill_items bi join bills b on b.id = bi.bill_id
      where b.status = 'paid' and b.billed_at > now() - make_interval(days => $1)
      group by bi.name order by revenue desc limit 10`,
    [days],
  );
  return r.rows;
}

export async function outletComparison(tx: Tx, days: number) {
  const r = await tx.query(
    `select o.id, o.name, o.city,
            coalesce(sum(b.total_paise),0)::bigint as revenue, count(b.id)::int as bills,
            case when count(b.id) > 0 then (sum(b.total_paise) / count(b.id))::bigint else 0 end as avg_bill,
            case when count(b.id) > 0 then round(100.0 * count(b.id) filter (where b.guest_id is not null) / count(b.id), 1)::float else 0 end as member_share,
            count(distinct g.id) filter (where g.enrolled_outlet_id = o.id and g.first_seen_at > now() - make_interval(days => $1))::int as enrolments,
            (select round(avg(rating)::numeric, 1)::float from feedback f where f.outlet_id = o.id and f.created_at > now() - make_interval(days => $1)) as rating,
            (select count(*)::int from feedback f where f.outlet_id = o.id and f.created_at > now() - make_interval(days => $1)) as feedback_count
       from outlets o
       left join bills b on b.outlet_id = o.id and b.status = 'paid' and b.billed_at > now() - make_interval(days => $1)
       left join guests g on g.id = b.guest_id
      where o.deleted_at is null group by o.id order by revenue desc`,
    [days],
  );
  return r.rows;
}

/** Staff leaderboard (names resolved by the route from the team list). */
export async function staffLeaderboard(tx: Tx, days: number) {
  const r = await tx.query<{ user_id: string; bills: number; enrolments: number; consented: number }>(
    `with b as (select captured_by as user_id, count(*)::int as bills from bills where captured_by is not null and billed_at > now() - make_interval(days => $1) group by 1),
          e as (select g.enrolled_by as user_id, count(*)::int as enrolments,
                       count(*) filter (where exists (select 1 from guest_consents c where c.guest_id = g.id and c.purpose = 'marketing' and c.status = 'granted'))::int as consented
                  from guests g where g.enrolled_by is not null and g.created_at > now() - make_interval(days => $1) group by 1)
     select coalesce(b.user_id, e.user_id) as user_id, coalesce(b.bills,0) as bills, coalesce(e.enrolments,0) as enrolments, coalesce(e.consented,0) as consented
       from b full join e on e.user_id = b.user_id order by enrolments desc, bills desc`,
    [days],
  );
  return r.rows;
}

export async function segmentSummary(tx: Tx) {
  const r = await tx.query<{ segment: string; guests: number; revenue: number; avg_visits: number; reachable: number }>(
    `select s.segment, count(*)::int as guests, coalesce(sum(s.monetary_paise),0)::bigint as revenue, round(avg(s.frequency)::numeric, 1)::float as avg_visits,
            count(*) filter (where (select c.status from guest_consents c where c.guest_id = s.id and c.channel = 'whatsapp' and c.purpose = 'marketing' order by c.created_at desc limit 1) = 'granted')::int as reachable
       from guest_rfm s group by s.segment`,
  );
  const order = Object.keys(SEGMENTS);
  return order
    .map((key) => {
      const row = r.rows.find((x) => x.segment === key);
      return { key, ...SEGMENTS[key]!, guests: row?.guests ?? 0, revenuePaise: row?.revenue ?? 0, avgVisits: row?.avg_visits ?? 0, reachable: row?.reachable ?? 0 };
    })
    .filter((s) => s.key !== "no_visits" || s.guests > 0);
}

/** Recent things that happened, for the dashboard's live feed. */
export async function activityFeed(tx: Tx, limit = 15) {
  const r = await tx.query<{ kind: string; at: Date; title: string; detail: string | null; ref: string | null; amount: number | null }>(
    `(select 'bill' as kind, b.billed_at as at, coalesce(g.name, 'Walk-in guest') as title, o.name as detail, b.guest_id::text as ref, b.total_paise as amount
        from bills b join outlets o on o.id = b.outlet_id left join guests g on g.id = b.guest_id where b.status = 'paid' order by b.billed_at desc limit $1)
     union all
     (select 'redeem', r.confirmed_at, coalesce(g.name, 'Guest'), coalesce(r.reward_name, 'Rewards'), r.guest_id::text, r.value_paise
        from redemptions r join guests g on g.id = r.guest_id where r.status = 'confirmed' order by r.confirmed_at desc limit $1)
     union all
     (select 'feedback', f.created_at, coalesce(g.name, 'Anonymous guest'), f.comment, f.id::text, f.rating
        from feedback f left join guests g on g.id = f.guest_id order by f.created_at desc limit $1)
     union all
     (select 'join', g.created_at, coalesce(g.name, 'New guest'), g.source, g.id::text, null
        from guests g where g.erased_at is null and g.source in ('qr','api') order by g.created_at desc limit $1)
     order by at desc limit $1`,
    [limit],
  );
  return r.rows;
}
