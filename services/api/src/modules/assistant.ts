/**
 * Owner assistant (approval-first). Suggestions are computed deterministically from the
 * restaurant's own numbers, each with its expected cost and return. Nothing is ever sent or
 * changed until the owner approves; approving a campaign suggestion only creates a DRAFT.
 *
 * Optionally, Claude writes a short weekly summary from AGGREGATE numbers only (no guest names,
 * phones or other PII leave the system).
 */
import Anthropic from "@anthropic-ai/sdk";
import type { Tx } from "@wapsi/db";
import { unitCostMicro, microToPaise } from "@wapsi/messaging";
import { badRequest } from "../errors.js";
import { audit } from "../lib/audit.js";
import { segmentSummary, overview } from "./analytics.js";
import { campaignReport, createCampaign, rateFor } from "./campaigns.js";
import { getSettings } from "./spend.js";
import { upsertJourney } from "./journeys.js";
import { updateReferralSettings, getReferralSettings } from "./referrals.js";

export interface Suggestion {
  id: string;
  kind: "campaign" | "journey" | "referrals" | "feedback" | "bills" | "budget" | "program";
  priority: number;
  title: string;
  body: string;
  costPaise: number | null;
  expectedRevenuePaise: number | null;
  basis: string;
  action: { type: "create_campaign"; segment: string; templateId: string } | { type: "enable_journey"; kind: string; templateId: string } | { type: "enable_referrals" } | { type: "link"; href: string; label: string };
  actionLabel: string;
}

const CONSERVATIVE_LIFT = 0.03; // 3 extra visits per 100 messages when there's no measured result yet

async function measuredLift(tx: Tx): Promise<{ rate: number; source: string }> {
  const c = await tx.query<{ id: string; name: string }>("select id, name from campaigns where status in ('sent','stopped_budget') order by started_at desc limit 3");
  for (const row of c.rows) {
    const r = await campaignReport(tx, row.id);
    if ((r.lift.confidence === "likely_real" || r.lift.confidence === "possible") && r.lift.liftBps !== null && r.lift.liftBps > 0)
      return { rate: r.lift.liftBps / 10000, source: `your "${row.name}" campaign (${(r.lift.liftBps / 100).toFixed(1)} extra visits per 100 guests, measured with a test group)` };
  }
  return { rate: CONSERVATIVE_LIFT, source: "a conservative assumption of 3 extra visits per 100 messages (you have no measured campaign yet)" };
}

export async function suggestions(tx: Tx, tenantId: string): Promise<Suggestion[]> {
  const out: Suggestion[] = [];
  const segs = await segmentSummary(tx);
  const ov = await overview(tx, 30, null);
  const avgBill = ov.kpis.find((k) => k.key === "avg_bill")?.value ?? 0;
  const templates = await tx.query<{ id: string; name: string; category: string; language: string }>("select id, name, category, language from templates where status = 'approved'");
  const marketing = templates.rows.find((t) => t.category === "marketing" && t.language === "en") ?? templates.rows.find((t) => t.category === "marketing");
  const lift = await measuredLift(tx);
  let unit = 0;
  try {
    unit = unitCostMicro(await rateFor(tx, "marketing"));
  } catch {
    unit = 0;
  }

  // 1. Win-back campaigns for slipping segments
  for (const key of ["cant_lose", "at_risk", "needs_attention"]) {
    const s = segs.find((x) => x.key === key);
    if (!s || s.reachable < 5 || !marketing || !unit) continue;
    const costPaise = microToPaise(unit * s.reachable);
    const expected = Math.round(s.reachable * lift.rate * avgBill);
    out.push({
      id: `winback:${key}`,
      kind: "campaign",
      priority: key === "cant_lose" ? 95 : key === "at_risk" ? 90 : 70,
      title: `Win back ${s.reachable} ${s.label.toLowerCase()} guests`,
      body: `${s.description} ${s.action}`,
      costPaise,
      expectedRevenuePaise: expected,
      basis: `Cost at Meta's marketing rate incl. GST. Expected revenue uses ${lift.source} × your ₹${Math.round(avgBill / 100)} average bill.`,
      action: { type: "create_campaign", segment: key, templateId: marketing.id },
      actionLabel: "Create draft campaign",
    });
  }

  // 2. Birthday automation off while birthdays are coming up
  const bday = await tx.query<{ enabled: boolean | null }>("select enabled from journeys where kind = 'birthday'");
  if (!bday.rows[0]?.enabled) {
    const upcoming = await tx.query<{ n: number }>(
      `select count(*)::int as n from guests where erased_at is null and birthday is not null
         and to_date(to_char(now() at time zone 'Asia/Kolkata', 'YYYY') || '-' || birthday, 'YYYY-MM-DD') between (now() at time zone 'Asia/Kolkata')::date and (now() at time zone 'Asia/Kolkata')::date + 14`,
    );
    const tpl = templates.rows.find((t) => t.name.includes("birthday")) ?? marketing;
    if (upcoming.rows[0]!.n > 0 && tpl)
      out.push({
        id: "journey:birthday",
        kind: "journey",
        priority: 80,
        title: `${upcoming.rows[0]!.n} members have birthdays in the next two weeks`,
        body: "Birthday messages are off. Turn them on and each guest gets a wish (and your birthday bonus) automatically.",
        costPaise: unit ? microToPaise(unit * upcoming.rows[0]!.n) : null,
        expectedRevenuePaise: null,
        basis: "Cost assumes every one of them has agreed to offers; guests without consent are skipped and cost nothing.",
        action: { type: "enable_journey", kind: "birthday", templateId: tpl.id },
        actionLabel: "Turn on birthday messages",
      });
  }

  // 3. Referrals off while there are many champions
  const ref = await getReferralSettings(tx, tenantId);
  const champs = segs.find((s) => s.key === "champions")?.guests ?? 0;
  if (!ref.enabled && champs >= 10)
    out.push({
      id: "referrals:enable",
      kind: "referrals",
      priority: 60,
      title: `Let your ${champs} champions bring friends`,
      body: "Referrals are off. When on, every guest's wallet gets a share link; both get points on the friend's first visit.",
      costPaise: null,
      expectedRevenuePaise: null,
      basis: "Costs only the points you choose to give, and only when a new guest actually visits.",
      action: { type: "enable_referrals" },
      actionLabel: "Turn on referrals",
    });

  // 4. Unhappy guests waiting, and the most-complained-about theme
  const fb = await tx.query<{ open: number; tag: string | null; tag_avg: number | null; tag_n: number | null }>(
    `select (select count(*)::int from feedback where rating <= 3 and status = 'open') as open,
            t.tag, t.avg as tag_avg, t.n as tag_n
       from (select tg as tag, round(avg(rating)::numeric,1)::float as avg, count(*)::int as n from feedback, unnest(tags) tg
              where created_at > now() - interval '30 days' group by tg having count(*) >= 3 order by avg(rating) asc limit 1) t
      right join (select 1) one on true`,
  );
  const f = fb.rows[0]!;
  if (f.open > 0)
    out.push({
      id: "feedback:open",
      kind: "feedback",
      priority: 85,
      title: `${f.open} unhappy guest${f.open === 1 ? " is" : "s are"} waiting for a reply`,
      body: f.tag && f.tag_avg && f.tag_avg < 3.5 ? `"${f.tag}" is your lowest-rated theme this month (${f.tag_avg}★ across ${f.tag_n} mentions). A quick call often turns a bad review into a regular.` : "A quick call often turns a bad review into a regular.",
      costPaise: null,
      expectedRevenuePaise: null,
      basis: "Feedback with 3 stars or fewer that nobody has marked as handled.",
      action: { type: "link", href: "/app/feedback", label: "Open feedback" },
      actionLabel: "Open inbox",
    });

  // 5. Held bills
  const held = await tx.query<{ n: number }>("select count(*)::int as n from bills where hold_reason is not null and review_status is null");
  if (held.rows[0]!.n > 0)
    out.push({
      id: "bills:held",
      kind: "bills",
      priority: 75,
      title: `${held.rows[0]!.n} bill${held.rows[0]!.n === 1 ? "" : "s"} on hold`,
      body: "These looked like duplicates or unusual bursts, so no points were credited. Release the genuine ones so guests aren't short-changed.",
      costPaise: null,
      expectedRevenuePaise: null,
      basis: "Bills flagged by your program's safety rules.",
      action: { type: "link", href: "/app/bills?tab=held", label: "Review bills" },
      actionLabel: "Review",
    });

  // 6. Budget nearly used
  const s = await getSettings(tx, tenantId);
  if (s.monthly_cap_micro > 0 && s.month_spent_micro / s.monthly_cap_micro >= 0.8)
    out.push({
      id: "budget:near",
      kind: "budget",
      priority: 65,
      title: `You've used ${Math.round((s.month_spent_micro / s.monthly_cap_micro) * 100)}% of this month's message budget`,
      body: "Automations stop sending when the budget runs out. Raise it if the messages are paying off.",
      costPaise: null,
      expectedRevenuePaise: null,
      basis: "Month-to-date WhatsApp spend vs your cap.",
      action: { type: "link", href: "/app/settings?tab=messaging", label: "Budget" },
      actionLabel: "Adjust budget",
    });

  return out.sort((a, b) => b.priority - a.priority);
}

export async function applySuggestion(tx: Tx, tenantId: string, s: Suggestion, actor: string | null) {
  await audit(tx, tenantId, { actorUserId: actor, action: "assistant.approve", entity: "suggestion", entityId: s.id });
  switch (s.action.type) {
    case "create_campaign": {
      const segLabel = s.title.replace(/^Win back \d+ /, "");
      const c = await createCampaign(tx, tenantId, { name: `Win back: ${segLabel}`, templateId: s.action.templateId, audience: { segment: s.action.segment } }, actor);
      return { result: "campaign_draft", campaignId: c.id, href: `/app/campaigns/${c.id}` };
    }
    case "enable_journey":
      await upsertJourney(tx, tenantId, s.action.kind as "birthday", { templateId: s.action.templateId, enabled: true, config: { daysEarly: 3 } }, actor);
      return { result: "journey_enabled", href: "/app/automations" };
    case "enable_referrals":
      await updateReferralSettings(tx, tenantId, { enabled: true }, actor);
      return { result: "referrals_enabled", href: "/app/referrals" };
    default:
      throw badRequest("not_applicable", "This suggestion is a link, not an action");
  }
}

// ------------------------------------------------------------------ optional weekly summary (Claude)

export async function weeklySummary(tx: Tx, restaurant: string, list: Suggestion[]): Promise<{ text: string | null; reason: string | null }> {
  const ov = await overview(tx, 7, null);
  const facts = {
    restaurant,
    period: "last 7 days vs the 7 days before",
    kpis: ov.kpis.map((k) => ({ metric: k.label, value: k.value, unit: k.unit, previous: k.previous, change: k.change })),
    suggestions: list.slice(0, 4).map((s) => ({ title: s.title, cost_paise: s.costPaise, expected_revenue_paise: s.expectedRevenuePaise })),
  };
  let client: Anthropic;
  try {
    client = new Anthropic();
  } catch {
    return { text: null, reason: "AI summary isn't configured on this server (no Anthropic credentials)." };
  }
  try {
    const response = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 1024,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system:
        "You write a short weekly note for a restaurant owner in India. Use plain, warm English a busy owner can read in 20 seconds: 3 to 4 sentences, no headings, no bullet points, no jargon. Use only the numbers given; never invent figures. Money values are in paise: convert to rupees with the ₹ sign and Indian digit grouping. Say what went well, what needs attention, and the single most useful next step from the suggestions. The owner approves every action themselves, so never say anything has been sent or done.",
      messages: [{ role: "user", content: JSON.stringify(facts) }],
    });
    if (response.stop_reason === "refusal") return { text: null, reason: "The summary couldn't be written this time." };
    const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim();
    return { text: text || null, reason: text ? null : "The summary came back empty." };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { text: null, reason: "AI summary isn't configured on this server (invalid Anthropic credentials)." };
    if (e instanceof Anthropic.RateLimitError) return { text: null, reason: "AI summary is busy right now. Try again in a minute." };
    if (e instanceof Anthropic.APIError) return { text: null, reason: `AI summary failed (${e.status}).` };
    return { text: null, reason: "AI summary isn't configured on this server (no Anthropic credentials)." };
  }
}
