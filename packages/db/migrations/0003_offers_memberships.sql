-- 0003: rewards catalogue, offers/coupons, prepaid memberships, payment orders.

-- Rewards catalogue: "Free filter coffee for 150 points"
create table reward_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  name text not null check (length(name) between 1 and 80),
  description text not null default '',
  emoji text not null default '🎁',
  cost_units int not null check (cost_units > 0),
  value_paise bigint not null default 0 check (value_paise >= 0),
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);
alter table redemptions add column reward_item_id uuid;
alter table redemptions add constraint redemptions_reward_item_fk foreign key (tenant_id, reward_item_id) references reward_items (tenant_id, id);

-- Offers: codes applied at the counter (percent off, flat off, or a free item)
create table offers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  code text not null check (code ~ '^[A-Z0-9]{3,16}$'),
  title text not null check (length(title) between 1 and 80),
  kind text not null check (kind in ('percent','flat','free_item')),
  percent_bps int check (percent_bps between 1 and 10000),
  flat_paise bigint check (flat_paise > 0),
  free_item text,
  max_discount_paise bigint check (max_discount_paise > 0),
  min_bill_paise bigint not null default 0 check (min_bill_paise >= 0),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  per_guest_limit int not null default 1 check (per_guest_limit between 1 and 100),
  total_limit int check (total_limit > 0),
  uses int not null default 0,
  active boolean not null default true,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (tenant_id, code),
  unique (tenant_id, id),
  check ((kind = 'percent') = (percent_bps is not null)),
  check ((kind = 'flat') = (flat_paise is not null)),
  check ((kind = 'free_item') = (free_item is not null)),
  check (ends_at is null or ends_at > starts_at)
);

create table offer_redemptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  offer_id uuid not null,
  guest_id uuid,
  outlet_id uuid not null,
  bill_total_paise bigint not null,
  discount_paise bigint not null,
  idempotency_key text not null,
  applied_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (tenant_id, idempotency_key),
  foreign key (tenant_id, offer_id) references offers (tenant_id, id),
  foreign key (tenant_id, guest_id) references guests (tenant_id, id),
  foreign key (tenant_id, outlet_id) references outlets (tenant_id, id)
);
create index on offer_redemptions (tenant_id, offer_id, guest_id);

-- Prepaid memberships: guests pay up front for perks (discount, faster earning)
create table membership_plans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  name text not null check (length(name) between 1 and 60),
  price_paise bigint not null check (price_paise > 0),
  duration_days int not null check (duration_days between 7 and 730),
  discount_bps int not null default 0 check (discount_bps between 0 and 5000),
  points_multiplier_bps int not null default 10000 check (points_multiplier_bps between 10000 and 50000),
  perks text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);

create table guest_memberships (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  plan_id uuid not null,
  guest_id uuid not null,
  outlet_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'active' check (status in ('active','cancelled')),
  paid_paise bigint not null,
  payment_method text not null check (payment_method in ('cash','upi','card')),
  sold_by uuid references users(id),
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, idempotency_key),
  foreign key (tenant_id, plan_id) references membership_plans (tenant_id, id),
  foreign key (tenant_id, guest_id) references guests (tenant_id, id),
  foreign key (tenant_id, outlet_id) references outlets (tenant_id, id),
  check (ends_at > starts_at)
);
create index on guest_memberships (tenant_id, guest_id, ends_at desc);

-- Razorpay orders for plan purchases (pending until the signed payment is verified)
create table payment_orders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  provider_order_id text not null unique,
  plan_code text not null,
  billing_interval text not null check (billing_interval in ('month','year')),
  outlets int not null,
  amount_paise bigint not null,
  status text not null default 'created' check (status in ('created','paid','failed')),
  provider_payment_id text,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

do $$
declare t text;
begin
  foreach t in array array['reward_items','offers','offer_redemptions','membership_plans','guest_memberships','payment_orders'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant_isolation on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t);
    execute format('grant select, insert, update, delete on %I to wapsi_app', t);
  end loop;
end $$;
