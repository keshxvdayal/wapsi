import type { Tx } from "@wapsi/db";
import { lookupHash } from "@wapsi/db";
import { notFound } from "../errors.js";
import { audit, emit } from "../lib/audit.js";

export const FEEDBACK_TAGS = ["Food", "Service", "Wait time", "Cleanliness", "Value for money", "Ambience"] as const;

/**
 * Guest feedback. Every guest is offered the public review link afterwards, regardless of the
 * rating: selectively asking only happy guests for reviews ("review gating") is not allowed.
 */
export async function submitFeedback(
  tx: Tx,
  tenantId: string,
  input: { outletId: string; rating: number; comment?: string | null; tags?: string[]; phone?: string | null; channel: "qr" | "whatsapp" | "staff" },
) {
  const o = await tx.query<{ google_review_url: string | null; name: string }>("select google_review_url, name from outlets where id = $1", [input.outletId]);
  if (!o.rows[0]) throw notFound("Outlet not found");
  let guestId: string | null = null;
  let billId: string | null = null;
  if (input.phone) {
    const g = await tx.query<{ id: string }>("select id from guests where phone_hash = $1 and erased_at is null", [lookupHash(input.phone)]);
    guestId = g.rows[0]?.id ?? null;
    if (guestId) {
      const b = await tx.query<{ id: string }>("select id from bills where guest_id = $1 and outlet_id = $2 and billed_at > now() - interval '2 days' order by billed_at desc limit 1", [guestId, input.outletId]);
      billId = b.rows[0]?.id ?? null;
    }
  }
  const tags = (input.tags ?? []).filter((t) => (FEEDBACK_TAGS as readonly string[]).includes(t));
  const reviewUrl = o.rows[0].google_review_url;
  const r = await tx.query<{ id: string }>(
    "insert into feedback (tenant_id, outlet_id, guest_id, bill_id, rating, comment, tags, channel, review_link_shown) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id",
    [tenantId, input.outletId, guestId, billId, input.rating, input.comment?.trim() || null, tags, input.channel, Boolean(reviewUrl)],
  );
  if (input.rating <= 3) await emit(tx, tenantId, "feedback.negative", { feedbackId: r.rows[0]!.id, outletId: input.outletId, rating: input.rating });
  return { id: r.rows[0]!.id, reviewUrl, outletName: o.rows[0].name };
}

export async function listFeedback(tx: Tx, q: { status?: string; maxRating?: number; outletId?: string; limit: number }) {
  const where: string[] = [];
  const params: unknown[] = [];
  const p = (v: unknown) => (params.push(v), `$${params.length}`);
  if (q.status) where.push(`f.status = ${p(q.status)}`);
  if (q.maxRating) where.push(`f.rating <= ${p(q.maxRating)}`);
  if (q.outletId) where.push(`f.outlet_id = ${p(q.outletId)}`);
  const r = await tx.query(
    `select f.id, f.rating, f.comment, f.tags, f.channel, f.status, f.resolution_note, f.resolved_at, f.created_at,
            o.name as outlet_name, g.id as guest_id, g.name as guest_name, g.phone_last4, g.visit_count
       from feedback f join outlets o on o.id = f.outlet_id left join guests g on g.id = f.guest_id
      ${where.length ? `where ${where.join(" and ")}` : ""} order by f.created_at desc limit ${p(q.limit)}`,
    params,
  );
  return r.rows;
}

export async function feedbackSummary(tx: Tx, days: number) {
  const s = await tx.query<{ n: number; avg: number | null; open_negative: number; promoters: number; detractors: number }>(
    `select count(*)::int as n, round(avg(rating)::numeric, 2)::float as avg,
            count(*) filter (where rating <= 3 and status = 'open')::int as open_negative,
            count(*) filter (where rating = 5)::int as promoters, count(*) filter (where rating <= 3)::int as detractors
       from feedback where created_at > now() - make_interval(days => $1)`,
    [days],
  );
  const dist = await tx.query<{ rating: number; n: number }>("select rating, count(*)::int as n from feedback where created_at > now() - make_interval(days => $1) group by rating order by rating", [days]);
  const tags = await tx.query<{ tag: string; n: number; avg: number }>(
    `select t as tag, count(*)::int as n, round(avg(rating)::numeric, 2)::float as avg from feedback, unnest(tags) t
      where created_at > now() - make_interval(days => $1) group by t order by n desc`,
    [days],
  );
  const weekly = await tx.query<{ week: string; avg: number; n: number }>(
    `select to_char(date_trunc('week', created_at at time zone 'Asia/Kolkata'), 'YYYY-MM-DD') as week, round(avg(rating)::numeric, 2)::float as avg, count(*)::int as n
       from feedback where created_at > now() - interval '12 weeks' group by 1 order by 1`,
  );
  const S = s.rows[0]!;
  return {
    count: S.n,
    average: S.avg,
    openNegative: S.open_negative,
    // Share of 5s minus share of 1–3s on a 5-point scale: a simple, explainable satisfaction score.
    netScore: S.n ? Math.round(((S.promoters - S.detractors) / S.n) * 100) : null,
    distribution: [1, 2, 3, 4, 5].map((r) => ({ rating: r, n: dist.rows.find((d) => d.rating === r)?.n ?? 0 })),
    tags: tags.rows,
    weekly: weekly.rows,
  };
}

export async function resolveFeedback(tx: Tx, tenantId: string, id: string, note: string, actor: string | null) {
  const r = await tx.query("update feedback set status = 'resolved', resolution_note = $2, resolved_by = $3, resolved_at = now() where id = $1 and status = 'open'", [id, note, actor]);
  if (!r.rowCount) throw notFound("Feedback not found or already resolved");
  await audit(tx, tenantId, { actorUserId: actor, action: "feedback.resolve", entity: "feedback", entityId: id });
}
