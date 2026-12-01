-- 0002: feedback & reviews, referrals, staff attribution, held-bill review, outlet review links.

alter table outlets add column google_review_url text;
alter table outlets add column address text not null default '';

-- Who recorded a bill (staff leaderboards, audit).
alter table bills add column captured_by uuid references users(id);
alter table bills add column review_status text check (review_status in ('released','rejected'));
alter table bills add column reviewed_by uuid references users(id);
alter table bills add column reviewed_at timestamptz;
create index on bills (tenant_id, captured_by, billed_at desc);

-- Guests who enrolled through staff (leaderboards).
alter table guests add column enrolled_by uuid references users(id);
alter table guests add column enrolled_outlet_id uuid;
alter table guests add column referral_code text;
create unique index guests_referral_code on guests (tenant_id, referral_code) where referral_code is not null;

-- ---------------------------------------------------------------- feedback

create table feedback (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  outlet_id uuid not null,
  guest_id uuid,
  bill_id uuid,
  rating int not null check (rating between 1 and 5),
  comment text check (length(comment) <= 2000),
  tags text[] not null default '{}',
  channel text not null check (channel in ('qr','whatsapp','staff')),
  status text not null default 'open' check (status in ('open','resolved')),
  resolution_note text,
  resolved_by uuid references users(id),
  resolved_at timestamptz,
  review_link_shown boolean not null default false,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, outlet_id) references outlets (tenant_id, id),
  foreign key (tenant_id, guest_id) references guests (tenant_id, id),
  foreign key (tenant_id, bill_id) references bills (tenant_id, id)
);
create index on feedback (tenant_id, created_at desc);
create index on feedback (tenant_id, status, rating);

-- ---------------------------------------------------------------- referrals

create table referral_settings (
  tenant_id uuid primary key references organizations(id),
  enabled boolean not null default false,
  referrer_bonus int not null default 100 check (referrer_bonus >= 0),
  referee_bonus int not null default 50 check (referee_bonus >= 0),
  monthly_cap_per_referrer int not null default 5 check (monthly_cap_per_referrer between 0 and 100),
  min_first_bill_paise bigint not null default 0,
  updated_at timestamptz not null default now()
);

create table referrals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  referrer_guest_id uuid not null,
  referee_guest_id uuid not null,
  status text not null check (status in ('pending','rewarded','rejected')),
  reject_reason text,
  qualifying_bill_id uuid,
  created_at timestamptz not null default now(),
  rewarded_at timestamptz,
  unique (tenant_id, referee_guest_id),
  foreign key (tenant_id, referrer_guest_id) references guests (tenant_id, id),
  foreign key (tenant_id, referee_guest_id) references guests (tenant_id, id),
  foreign key (tenant_id, qualifying_bill_id) references bills (tenant_id, id),
  check (referrer_guest_id <> referee_guest_id)
);
create index on referrals (tenant_id, referrer_guest_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['feedback','referral_settings','referrals'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant_isolation on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t);
    execute format('grant select, insert, update, delete on %I to wapsi_app', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- guest segments (RFM)
-- Recency = days since last paid visit; Frequency = paid visits in the last 365 days;
-- Monetary = spend in the last 365 days. security_invoker keeps RLS in force through the view.
create view guest_rfm with (security_invoker = true) as
select g.id,
       g.tenant_id,
       g.name,
       g.phone_last4,
       g.created_at,
       g.first_seen_at,
       g.last_visit_at,
       g.visit_count,
       g.total_spend_paise,
       coalesce(a.visits_365, 0) as frequency,
       coalesce(a.spend_365, 0) as monetary_paise,
       case when g.last_visit_at is null then null else (extract(epoch from now() - g.last_visit_at) / 86400)::int end as recency_days,
       case
         when g.last_visit_at is null then 'no_visits'
         when now() - g.last_visit_at <= interval '30 days' and coalesce(a.visits_365, 0) >= 6 then 'champions'
         when now() - g.last_visit_at <= interval '60 days' and coalesce(a.visits_365, 0) >= 3 then 'loyal'
         when now() - g.last_visit_at <= interval '30 days' and coalesce(a.visits_365, 0) <= 1 then 'new'
         when now() - g.last_visit_at <= interval '45 days' then 'promising'
         when now() - g.last_visit_at <= interval '120 days' and coalesce(a.visits_365, 0) >= 3 then 'at_risk'
         when now() - g.last_visit_at > interval '120 days' and coalesce(a.visits_365, 0) >= 6 then 'cant_lose'
         when now() - g.last_visit_at <= interval '120 days' then 'needs_attention'
         when now() - g.last_visit_at <= interval '240 days' then 'hibernating'
         else 'lost'
       end as segment
  from guests g
  left join (
    select guest_id, count(*)::int as visits_365, sum(total_paise)::bigint as spend_365
      from bills
     where status = 'paid' and guest_id is not null and billed_at > now() - interval '365 days'
     group by guest_id
  ) a on a.guest_id = g.id
 where g.erased_at is null;

grant select on guest_rfm to wapsi_app;
