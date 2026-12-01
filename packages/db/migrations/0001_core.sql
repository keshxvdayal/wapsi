-- 0001: core schema. See DECISIONS.md ADR-002/003/005/009.
-- Conventions: uuid ids, tenant_id on every tenant table, money in paise (bigint),
-- message costs in micro-INR (bigint), timestamps in UTC (timestamptz).

create extension if not exists pgcrypto;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'wapsi_app') then
    create role wapsi_app nologin nobypassrls;
  end if;
end $$;
-- Lets the connecting (owner) role switch into wapsi_app per transaction.
do $$ begin execute format('grant wapsi_app to %I', current_user); exception when others then null; end $$;

create or replace function app_tenant_id() returns uuid language sql stable as $$
  select nullif(current_setting('app.tenant_id', true), '')::uuid
$$;

create or replace function forbid_mutation() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only (attempted %)', tg_table_name, tg_op using errcode = 'P0001';
end $$;

create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- ---------------------------------------------------------------- global tables

create table plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  description text not null default '',
  monthly_paise bigint not null check (monthly_paise >= 0),
  annual_paise bigint not null check (annual_paise >= 0),
  entitlements jsonb not null,
  public boolean not null default true,
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now()
);

create table rate_cards (
  id uuid primary key default gen_random_uuid(),
  country char(2) not null,
  category text not null check (category in ('marketing','utility','authentication','service')),
  rate_micro bigint not null check (rate_micro >= 0),
  tax_bps int not null check (tax_bps between 0 and 10000),
  effective_from timestamptz not null,
  effective_to timestamptz,
  source text not null,
  created_at timestamptz not null default now(),
  check (effective_to is null or effective_to > effective_from)
);
create index on rate_cards (country, category, effective_from desc);

create table users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  phone_hash text unique,
  phone_enc text,
  name text not null default '',
  locale text not null default 'en',
  is_staff_admin boolean not null default false,
  created_at timestamptz not null default now(),
  check (email is not null or phone_hash is not null)
);

create table otp_challenges (
  id uuid primary key default gen_random_uuid(),
  purpose text not null check (purpose in ('login')),
  target_hash text not null,
  code_hash text not null,
  attempts int not null default 0,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index on otp_challenges (target_hash, created_at desc);

create table invoice_counters (
  fy text primary key,
  seq int not null default 0
);

create table feature_flags (
  key text not null,
  tenant_id uuid,
  enabled boolean not null,
  created_at timestamptz not null default now(),
  unique nulls not distinct (key, tenant_id)
);

-- ---------------------------------------------------------------- tenancy

create table organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  legal_name text,
  gstin text,
  state_code char(2),
  locale text not null default 'en',
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  tenant_id uuid references organizations(id),
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table brands (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  name text not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);

create table outlets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  brand_id uuid not null,
  name text not null,
  city text not null default '',
  state_code char(2),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (tenant_id, id),
  foreign key (tenant_id, brand_id) references brands (tenant_id, id)
);

create table memberships (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  user_id uuid not null references users(id),
  role text not null check (role in ('owner','brand_manager','outlet_manager','cashier','analyst','partner')),
  outlet_id uuid,
  created_at timestamptz not null default now(),
  unique (tenant_id, user_id),
  foreign key (tenant_id, outlet_id) references outlets (tenant_id, id)
);

create table api_keys (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  outlet_id uuid not null,
  name text not null,
  prefix text not null unique,
  key_hash text not null,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  foreign key (tenant_id, outlet_id) references outlets (tenant_id, id)
);

create table integrations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  outlet_id uuid not null,
  source text not null,
  secret_enc text not null,
  config jsonb not null default '{}',
  status text not null default 'active' check (status in ('active','paused','error')),
  last_bill_at timestamptz,
  bills_received bigint not null default 0,
  error_count bigint not null default 0,
  last_error text,
  last_error_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, outlet_id) references outlets (tenant_id, id)
);

-- ---------------------------------------------------------------- guests & consent

create table guests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  phone_hash text not null,
  phone_enc text not null,
  phone_last4 char(4) not null,
  name text,
  email text,
  birthday char(5) check (birthday ~ '^\d{2}-\d{2}$'),
  anniversary char(5) check (anniversary ~ '^\d{2}-\d{2}$'),
  source text not null,
  first_seen_at timestamptz not null default now(),
  last_visit_at timestamptz,
  visit_count int not null default 0,
  total_spend_paise bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  erased_at timestamptz,
  unique (tenant_id, phone_hash),
  unique (tenant_id, id)
);
create index on guests (tenant_id, last_visit_at);
create trigger guests_touch before update on guests for each row execute function touch_updated_at();

create table guest_consents (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  guest_id uuid not null,
  channel text not null check (channel in ('whatsapp','sms','email')),
  purpose text not null check (purpose in ('marketing','transactional')),
  status text not null check (status in ('granted','revoked')),
  source text not null,
  notice_version text not null,
  captured_by uuid references users(id),
  created_at timestamptz not null default now(),
  foreign key (tenant_id, guest_id) references guests (tenant_id, id)
);
create index on guest_consents (tenant_id, guest_id, channel, purpose, created_at desc);
create trigger guest_consents_append_only before update or delete on guest_consents for each row execute function forbid_mutation();

-- ---------------------------------------------------------------- bills

create table bills (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  outlet_id uuid not null,
  guest_id uuid,
  source text not null,
  external_id text not null,
  status text not null check (status in ('paid','refunded','cancelled')),
  channel text not null default 'unknown',
  billed_at timestamptz not null,
  total_paise bigint not null check (total_paise >= 0),
  tax_paise bigint not null default 0,
  delivery_paise bigint not null default 0,
  service_charge_paise bigint not null default 0,
  discount_paise bigint not null default 0,
  eligible_paise bigint not null default 0,
  hold_reason text,
  raw jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, outlet_id, source, external_id),
  unique (tenant_id, id),
  foreign key (tenant_id, outlet_id) references outlets (tenant_id, id),
  foreign key (tenant_id, guest_id) references guests (tenant_id, id)
);
create index on bills (tenant_id, guest_id, billed_at desc);
create index on bills (tenant_id, billed_at desc);
create trigger bills_touch before update on bills for each row execute function touch_updated_at();

create table bill_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  bill_id uuid not null,
  name text not null,
  category text,
  quantity numeric(10,3) not null default 1,
  amount_paise bigint not null,
  discounted boolean not null default false,
  foreign key (tenant_id, bill_id) references bills (tenant_id, id)
);
create index on bill_items (tenant_id, bill_id);

-- ---------------------------------------------------------------- loyalty

create table loyalty_programs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  brand_id uuid not null,
  name text not null,
  status text not null default 'draft' check (status in ('draft','live','paused')),
  draft_rules jsonb not null,
  template_id text,
  current_version int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, brand_id) references brands (tenant_id, id)
);
-- Phase 1: one live program per brand.
create unique index loyalty_programs_one_live on loyalty_programs (tenant_id, brand_id) where status = 'live';
create trigger loyalty_programs_touch before update on loyalty_programs for each row execute function touch_updated_at();

create table program_versions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  program_id uuid not null,
  version int not null check (version > 0),
  rules jsonb not null,
  effective_from timestamptz not null,
  published_at timestamptz not null default now(),
  published_by uuid references users(id),
  unique (program_id, version),
  unique (tenant_id, id),
  foreign key (tenant_id, program_id) references loyalty_programs (tenant_id, id)
);
create trigger program_versions_append_only before update or delete on program_versions for each row execute function forbid_mutation();

create table ledger_accounts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  program_id uuid not null,
  owner_type text not null check (owner_type in ('guest','system')),
  guest_id uuid,
  system_kind text check (system_kind in ('issued','redeemed','expired','writeoff','adjustment')),
  balance bigint not null default 0,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  check ((owner_type = 'guest') = (guest_id is not null)),
  check ((owner_type = 'system') = (system_kind is not null)),
  -- THE invariant: guests never go negative.
  constraint guest_balance_non_negative check (owner_type <> 'guest' or balance >= 0),
  foreign key (tenant_id, program_id) references loyalty_programs (tenant_id, id),
  foreign key (tenant_id, guest_id) references guests (tenant_id, id)
);
create unique index ledger_accounts_guest on ledger_accounts (program_id, guest_id) where owner_type = 'guest';
create unique index ledger_accounts_system on ledger_accounts (program_id, system_kind) where owner_type = 'system';

create table redemptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  program_id uuid not null,
  guest_id uuid not null,
  outlet_id uuid not null,
  units bigint not null check (units > 0),
  value_paise bigint not null,
  bill_total_paise bigint not null,
  reward_name text,
  status text not null check (status in ('pending','confirmed','expired','cancelled','reversed')),
  otp_hash text,
  otp_expires_at timestamptz,
  otp_attempts int not null default 0,
  requested_by uuid references users(id),
  created_at timestamptz not null default now(),
  confirmed_at timestamptz,
  unique (tenant_id, id),
  foreign key (tenant_id, program_id) references loyalty_programs (tenant_id, id),
  foreign key (tenant_id, guest_id) references guests (tenant_id, id),
  foreign key (tenant_id, outlet_id) references outlets (tenant_id, id)
);

create table ledger_transactions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  program_id uuid not null,
  kind text not null check (kind in ('earn','bonus','redeem','expire','reverse','adjust')),
  idempotency_key text not null,
  guest_id uuid,
  bill_id uuid,
  redemption_id uuid,
  reverses_txn_id uuid references ledger_transactions(id),
  program_version_id uuid,
  units bigint not null,
  expires_at timestamptz,
  actor_user_id uuid references users(id),
  note text,
  created_at timestamptz not null default now(),
  unique (tenant_id, idempotency_key),
  unique (tenant_id, id),
  foreign key (tenant_id, program_id) references loyalty_programs (tenant_id, id),
  foreign key (tenant_id, guest_id) references guests (tenant_id, id),
  foreign key (tenant_id, bill_id) references bills (tenant_id, id),
  foreign key (tenant_id, redemption_id) references redemptions (tenant_id, id),
  foreign key (tenant_id, program_version_id) references program_versions (tenant_id, id)
);
-- A transaction can be reversed at most once.
create unique index ledger_transactions_one_reversal on ledger_transactions (reverses_txn_id) where reverses_txn_id is not null;
create index on ledger_transactions (tenant_id, guest_id, created_at);
create index on ledger_transactions (tenant_id, bill_id);
create trigger ledger_transactions_append_only before update or delete on ledger_transactions for each row execute function forbid_mutation();

create table ledger_entries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  txn_id uuid not null,
  account_id uuid not null,
  amount bigint not null check (amount <> 0),
  created_at timestamptz not null default now(),
  foreign key (tenant_id, txn_id) references ledger_transactions (tenant_id, id),
  foreign key (tenant_id, account_id) references ledger_accounts (tenant_id, id)
);
create index on ledger_entries (txn_id);
create index on ledger_entries (account_id);
create trigger ledger_entries_append_only before update or delete on ledger_entries for each row execute function forbid_mutation();

create or replace function ledger_check_balanced() returns trigger language plpgsql as $$
declare s numeric; n int;
begin
  select coalesce(sum(amount), 0), count(*) into s, n from ledger_entries where txn_id = new.txn_id;
  if s <> 0 or n < 2 then
    raise exception 'ledger transaction % is unbalanced (sum %, entries %)', new.txn_id, s, n using errcode = 'P0002';
  end if;
  return null;
end $$;
create constraint trigger ledger_entries_balanced after insert on ledger_entries
  deferrable initially deferred for each row execute function ledger_check_balanced();

-- ---------------------------------------------------------------- messaging

create table messaging_settings (
  tenant_id uuid primary key references organizations(id),
  monthly_cap_micro bigint not null default 0 check (monthly_cap_micro >= 0),
  budget_month char(7) not null default to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM'),
  month_spent_micro bigint not null default 0 check (month_spent_micro >= 0),
  quiet_start_minute int not null default 1260,
  quiet_end_minute int not null default 540,
  frequency_cap int not null default 2,
  frequency_window_days int not null default 7,
  holdout_bps int not null default 1000 check (holdout_bps between 0 and 5000),
  attribution_days int not null default 14 check (attribution_days between 1 and 90),
  updated_at timestamptz not null default now()
);

create table whatsapp_accounts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  provider text not null check (provider in ('meta_cloud','fake')),
  waba_id text,
  phone_number_id text unique,
  display_number text,
  access_token_enc text,
  status text not null default 'connected' check (status in ('connected','disconnected')),
  quality_rating text,
  messaging_limit text,
  created_at timestamptz not null default now()
);
create unique index whatsapp_accounts_one_connected on whatsapp_accounts (tenant_id) where status = 'connected';

create table templates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  name text not null check (name ~ '^[a-z0-9_]{1,64}$'),
  language text not null,
  category text not null check (category in ('marketing','utility','authentication')),
  body text not null,
  variable_count int not null default 0,
  status text not null default 'draft' check (status in ('draft','submitted','approved','rejected')),
  provider_template_id text,
  rejection_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, name, language),
  unique (tenant_id, id)
);
create trigger templates_touch before update on templates for each row execute function touch_updated_at();

create table campaigns (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  name text not null,
  template_id uuid not null,
  audience jsonb not null,
  variables jsonb not null default '[]',
  status text not null default 'draft' check (status in ('draft','queued','sending','sent','stopped_budget','cancelled')),
  holdout_bps int not null check (holdout_bps between 0 and 5000),
  estimate jsonb,
  spent_micro bigint not null default 0,
  scheduled_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  created_by uuid references users(id),
  approved_by uuid references users(id),
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, template_id) references templates (tenant_id, id)
);

create table campaign_recipients (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  campaign_id uuid not null,
  guest_id uuid not null,
  grp text not null check (grp in ('treated','control')),
  status text not null check (status in ('queued','suppressed','holdout','sending','sent','delivered','read','failed','skipped_budget')),
  suppression_reason text,
  cost_micro bigint not null default 0,
  provider_message_id text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (campaign_id, guest_id),
  unique (tenant_id, id),
  foreign key (tenant_id, campaign_id) references campaigns (tenant_id, id),
  foreign key (tenant_id, guest_id) references guests (tenant_id, id)
);
create index on campaign_recipients (campaign_id, status);
create index on campaign_recipients (provider_message_id) where provider_message_id is not null;
create index on campaign_recipients (tenant_id, guest_id, sent_at desc);

create table message_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  recipient_id uuid,
  provider_message_id text not null,
  status text not null,
  billable boolean,
  at timestamptz not null,
  raw jsonb,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, recipient_id) references campaign_recipients (tenant_id, id)
);
create index on message_events (tenant_id, provider_message_id);

create table message_wallet_entries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  kind text not null check (kind in ('charge','refund','topup')),
  amount_micro bigint not null,
  budget_month char(7) not null,
  campaign_id uuid,
  recipient_id uuid,
  rate_card_id uuid references rate_cards(id),
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, idempotency_key)
);
create trigger message_wallet_append_only before update or delete on message_wallet_entries for each row execute function forbid_mutation();

create table journeys (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  kind text not null check (kind in ('welcome','birthday','winback_30','winback_60','winback_90','points_expiry')),
  template_id uuid,
  enabled boolean not null default false,
  config jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique (tenant_id, kind),
  foreign key (tenant_id, template_id) references templates (tenant_id, id)
);

create table journey_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  journey_id uuid not null references journeys(id),
  guest_id uuid not null,
  run_key text not null,
  status text not null,
  grp text not null default 'treated' check (grp in ('treated','control')),
  provider_message_id text,
  cost_micro bigint not null default 0,
  created_at timestamptz not null default now(),
  unique (tenant_id, journey_id, guest_id, run_key),
  foreign key (tenant_id, guest_id) references guests (tenant_id, id)
);

-- ---------------------------------------------------------------- billing

create index on journey_runs (provider_message_id) where provider_message_id is not null;

create table subscriptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  plan_id uuid not null references plans(id),
  status text not null check (status in ('active','paused','cancelled','past_due')),
  billing_interval text not null check (billing_interval in ('month','year')),
  outlets int not null default 1 check (outlets > 0),
  current_period_start timestamptz not null,
  current_period_end timestamptz not null,
  cancel_at_period_end boolean not null default false,
  provider text not null default 'none',
  provider_subscription_id text unique,
  created_at timestamptz not null default now()
);
create unique index subscriptions_one_current on subscriptions (tenant_id) where status in ('active','paused','past_due');

create table invoices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  number text not null unique,
  issued_at timestamptz not null default now(),
  lines jsonb not null,
  subtotal_paise bigint not null,
  cgst_paise bigint not null,
  sgst_paise bigint not null,
  igst_paise bigint not null,
  total_paise bigint not null,
  customer_gstin text,
  customer_state char(2) not null,
  status text not null check (status in ('issued','paid','void')),
  provider_payment_id text unique
);

-- ---------------------------------------------------------------- audit & outbox

create table audit_logs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references organizations(id),
  actor_user_id uuid references users(id),
  actor_api_key_id uuid,
  action text not null,
  entity text not null,
  entity_id text,
  data jsonb not null default '{}',
  ip inet,
  created_at timestamptz not null default now()
);
create index on audit_logs (tenant_id, created_at desc);
create trigger audit_logs_append_only before update or delete on audit_logs for each row execute function forbid_mutation();

create table outbox (
  id bigserial primary key,
  tenant_id uuid not null references organizations(id),
  topic text not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  published_at timestamptz
);
create index outbox_unpublished on outbox (id) where published_at is null;

-- ---------------------------------------------------------------- RLS
-- RLS is enabled (not forced): it always applies to wapsi_app, the non-owner role every
-- tenant request runs as. The owner role is used only by the reviewed system queries in
-- services/api/src/db/system.ts and by migrations. See ADR-002.

do $$
declare t text;
begin
  foreach t in array array[
    'brands','outlets','memberships','api_keys','integrations','guests','guest_consents','bills','bill_items',
    'loyalty_programs','program_versions','ledger_accounts','redemptions','ledger_transactions','ledger_entries',
    'messaging_settings','whatsapp_accounts','templates','campaigns','campaign_recipients','message_events',
    'message_wallet_entries','journeys','journey_runs','subscriptions','invoices','audit_logs','outbox'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant_isolation on %I using (tenant_id = app_tenant_id()) with check (tenant_id = app_tenant_id())', t);
    execute format('grant select, insert, update, delete on %I to wapsi_app', t);
  end loop;
end $$;

alter table organizations enable row level security;
create policy tenant_isolation on organizations using (id = app_tenant_id()) with check (id = app_tenant_id());
grant select, update on organizations to wapsi_app;

-- Append-only tables: no update/delete for the app role at all (triggers also enforce it).
revoke update, delete on ledger_entries, ledger_transactions, audit_logs, guest_consents, program_versions, message_wallet_entries from wapsi_app;

grant select on plans, rate_cards, feature_flags to wapsi_app;
grant usage on sequence outbox_id_seq to wapsi_app;
