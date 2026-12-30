-- Belong schema (multi-tenant church membership management)

create table if not exists organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  plan_status text not null default 'trialing'
    check (plan_status in ('trialing', 'active', 'pending_review', 'canceled')),
  trial_ends_at timestamptz not null,
  payment_reference text,
  payment_submitted_at timestamptz,
  subscribed_at timestamptz,
  created_at timestamptz not null default now()
);

-- Monthly subscription cycle. An active/pending_review org keeps access until
-- current_period_end + a grace window; verifying a payment advances this by a
-- month. Orgs that were already paid when the column is first added get one month
-- so this migration doesn't lock them out. That backfill must run only then: this
-- file is re-applied on deploys, and a later null just means "has never paid".
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = current_schema()
      and table_name = 'organizations' and column_name = 'current_period_end'
  ) then
    alter table organizations add column current_period_end timestamptz;
    update organizations
      set current_period_end = now() + interval '1 month'
      where plan_status in ('active', 'pending_review');
  end if;
end $$;

create table if not exists households (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,               -- e.g. "Adams family"
  address text,
  created_at timestamptz not null default now()
);

create index if not exists idx_households_org on households(organization_id);

create table if not exists members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  full_name text not null,
  date_of_birth date,
  gender text check (gender in ('Male', 'Female')),
  marital_status text check (marital_status in ('Single', 'Married', 'Widowed', 'Divorced')),
  phone text,
  email text,
  address text,
  photo_url text,

  membership_status text not null default 'Visitor'
    check (membership_status in ('Visitor', 'New convert', 'Member', 'Inactive')),
  date_joined date,
  baptism_date date,
  occupation text,
  emergency_contact_name text,
  emergency_contact_phone text,

  household_id uuid references households(id) on delete set null,
  is_head_of_household boolean not null default false,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_members_org on members(organization_id);
create index if not exists idx_members_household on members(household_id);
create index if not exists idx_members_status on members(membership_status);
create index if not exists idx_members_name on members(full_name);

create table if not exists ministries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,          -- Choir, Ushering, Youth, etc.
  unique (organization_id, name)
);

create index if not exists idx_ministries_org on ministries(organization_id);

-- New churches get a starter set of ministries at signup (see /auth/signup).
-- This flag makes the backfill below run once per org, so a church that later
-- deletes or never wants the defaults isn't re-seeded every time this file is
-- re-applied.
alter table organizations add column if not exists starter_ministries_seeded boolean not null default false;

insert into ministries (organization_id, name)
select o.id, s.name
from organizations o
cross join (values ('Women''s Ministries'), ('Men''s Ministries'), ('Worship'), ('Choir'), ('Youth'), ('Sunday School')) as s(name)
where not o.starter_ministries_seeded
  and not exists (select 1 from ministries m where m.organization_id = o.id)
on conflict (organization_id, name) do nothing;

update organizations set starter_ministries_seeded = true where not starter_ministries_seeded;

create table if not exists member_ministries (
  member_id uuid not null references members(id) on delete cascade,
  ministry_id uuid not null references ministries(id) on delete cascade,
  primary key (member_id, ministry_id)
);

create table if not exists services (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  service_date date not null,
  service_type text not null default 'Sunday'  -- Sunday, Midweek, Special
);

create index if not exists idx_services_org on services(organization_id);

-- Optional event name for a service (e.g. "Mother's Day", "Christmas service") and
-- an optional manually-entered visitor headcount for that service. Both nullable,
-- added after the table first shipped.
alter table services add column if not exists name text;
alter table services add column if not exists visitor_count integer;

create index if not exists idx_services_org_date on services(organization_id, service_date);

-- POST /attendance/services relies on this to find-or-create in one statement.
-- It fails if a church already has two services of one type on one date: merge
-- those by hand, since only the church knows if they were really one service.
create unique index if not exists idx_services_org_date_type
  on services(organization_id, service_date, service_type);

create table if not exists attendance (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  service_id uuid not null references services(id) on delete cascade,
  member_id uuid not null references members(id) on delete cascade,
  present boolean not null default true,
  unique (service_id, member_id)
);

create index if not exists idx_attendance_org on attendance(organization_id);

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  email text not null unique,
  password_hash text not null,
  role text not null default 'staff' check (role in ('admin', 'staff', 'leader')),
  created_at timestamptz not null default now()
);

create index if not exists idx_users_org on users(organization_id);

-- Platform operator flag (cross-tenant). Unlike `role`, which is scoped to one
-- organization, a super-admin can view every org and manage its subscription via
-- the /admin API tier. Granted deliberately with api/src/promote-superadmin.ts.
alter table users add column if not exists is_superadmin boolean not null default false;

-- Copied into each login token and compared on every request (requireAuth in
-- api/src/auth.ts). Adding one ends all of a user's existing sessions.
alter table users add column if not exists session_version integer not null default 0;

create table if not exists password_resets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token text not null unique,
  expires_at timestamptz not null,
  used boolean not null default false,
  created_at timestamptz not null default now()
);

-- Public visitor self-check-in (QR code intake).
-- Each organization has an opaque, rotatable token that its QR code / link encodes;
-- visitors scan it and submit their details with no login. Submissions land in
-- visitor_checkins as 'new' for staff to review and convert into members.
alter table organizations
  add column if not exists public_intake_token text unique,
  add column if not exists public_intake_enabled boolean not null default true;

-- Backfill a token for any organization created before this feature existed.
-- Two v4 UUIDs (hex, dashes stripped) = 64 unguessable chars, using only core
-- functions so no pgcrypto extension is required. New orgs get their token from
-- the API at signup instead.
update organizations
  set public_intake_token =
    replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
  where public_intake_token is null;

create table if not exists visitor_checkins (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  full_name text not null,
  phone text,
  email text,
  address text,
  first_time boolean,
  prayer_request text,
  status text not null default 'new'
    check (status in ('new', 'converted', 'dismissed')),
  converted_member_id uuid references members(id) on delete set null,
  checked_in_at timestamptz not null default now(),   -- the auto-recorded entry time
  created_at timestamptz not null default now()
);

create index if not exists idx_visitor_checkins_org on visitor_checkins(organization_id, status);

-- Membership status change log. The members table only keeps the *current*
-- status; this records every transition (with a synthetic enrolment row per
-- member, old_status null) so growth / conversion-pipeline reports can look
-- back over time. Written from api/src/routes/members.ts on create / status
-- change / import.
create table if not exists member_status_history (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  member_id uuid not null references members(id) on delete cascade,
  old_status text,                 -- null for the initial enrolment row
  new_status text not null,
  changed_at timestamptz not null default now()
);

create index if not exists idx_msh_org on member_status_history(organization_id, changed_at);
create index if not exists idx_msh_member on member_status_history(member_id, changed_at);

-- Backfill one synthetic "enrolled" row per existing member, dated to when the
-- member record was created. Safe to re-run: only inserts where the member has
-- no history rows yet.
insert into member_status_history (organization_id, member_id, old_status, new_status, changed_at)
select m.organization_id, m.id, null, m.membership_status, m.created_at
from members m
where not exists (select 1 from member_status_history h where h.member_id = m.id);

-- Organization regional/financial settings
alter table organizations add column if not exists currency text not null default 'GYD';
alter table organizations add column if not exists fiscal_year_start_month integer not null default 9;

-- Expand users.role to support 'treasurer' alongside admin/staff/leader.
do $$
declare
  cname text;
begin
  select conname into cname
  from pg_constraint
  where conrelid = 'users'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) like '%role%';
  if cname is not null and not exists (
    select 1 from pg_constraint
    where conrelid = 'users'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%treasurer%'
  ) then
    execute format('alter table users drop constraint %I', cname);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'users'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%treasurer%'
  ) then
    alter table users add constraint users_role_check check (role in ('admin', 'staff', 'leader', 'treasurer'));
  end if;
end $$;

-- Team invitations (Slice 1). Raw invite tokens are emailed once; only the
-- SHA-256 hash is stored in the database.
create table if not exists team_invites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  email text not null,
  role text not null check (role in ('staff', 'leader', 'treasurer')),
  token_hash text not null unique,
  invited_by uuid references users(id) on delete set null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_team_invites_org on team_invites(organization_id);
create index if not exists idx_team_invites_email on team_invites(lower(email));

-- Pastoral follow-up notes per member.
create table if not exists member_notes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  member_id uuid not null references members(id) on delete cascade,
  author_id uuid references users(id) on delete set null,
  author_name text not null,
  body text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_member_notes_member on member_notes(organization_id, member_id, created_at desc);

-- Giving / Contributions (Slices 3 & 4)
create table if not exists contribution_categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  goal_amount numeric(12,2),
  created_at timestamptz not null default now(),
  unique (organization_id, name)
);

create index if not exists idx_contrib_cats_org on contribution_categories(organization_id);

alter table organizations add column if not exists starter_categories_seeded boolean not null default false;

insert into contribution_categories (organization_id, name, sort_order)
select o.id, s.name, s.ord
from organizations o
cross join (values ('Offering', 1), ('Tithes', 2), ('Building Fund', 3), ('Other Donations', 4), ('Alabaster', 5), ('Harvest', 6)) as s(name, ord)
where not o.starter_categories_seeded
  and not exists (select 1 from contribution_categories c where c.organization_id = o.id)
on conflict (organization_id, name) do nothing;

update organizations set starter_categories_seeded = true where not starter_categories_seeded;

insert into contribution_categories (organization_id, name, sort_order)
select o.id, 'Other Donations', 4 from organizations o
where not exists (select 1 from contribution_categories c
                  where c.organization_id = o.id and lower(c.name) = 'other donations')
on conflict do nothing;

create table if not exists contributions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  member_id uuid references members(id) on delete set null,
  category_id uuid not null references contribution_categories(id),
  amount numeric(12,2) not null check (amount > 0),
  received_on date not null,
  method text not null check (method in ('cash', 'cheque', 'mmg', 'bank_transfer')),
  reference text,
  service_id uuid references services(id) on delete set null,
  note text,
  recorded_by uuid references users(id) on delete set null,
  recorded_by_name text,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references users(id) on delete set null,
  voided_by_name text,
  void_reason text
);

create index if not exists idx_contributions_org_date on contributions(organization_id, received_on desc);
create index if not exists idx_contributions_member on contributions(organization_id, member_id);
create index if not exists idx_contributions_category on contributions(organization_id, category_id);

alter table contributions add column if not exists donor_name text;

-- Annual Church Ledger (income, expenses, opening balance, bank vs cash at year end)
create table if not exists ledger_years (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  start_year integer not null,
  opening_balance numeric(12,2) not null default 0,
  bank_balance numeric(12,2),
  updated_at timestamptz not null default now(),
  unique (organization_id, start_year)
);

create index if not exists idx_ledger_years_org on ledger_years(organization_id);

create table if not exists ledger_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  entry_date date not null,
  entry_type text not null check (entry_type in ('income', 'expense')),
  category text not null,
  details text,
  amount numeric(12,2) not null check (amount > 0),
  reference text,
  recorded_by uuid references users(id) on delete set null,
  recorded_by_name text,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references users(id) on delete set null,
  voided_by_name text,
  void_reason text
);

create index if not exists idx_ledger_entries_org_date on ledger_entries(organization_id, entry_date desc);

-- Gifts stay in Giving. Each day's active gifts appear once per fund, without donor details.
create or replace view ledger_activity as
select id::text, organization_id, entry_date, entry_type, category, details, amount,
       reference, recorded_by_name, created_at, voided_at, voided_by_name, void_reason,
       'manual'::text as source, null::uuid as giving_category_id
from ledger_entries
union all
select 'giving:' || c.category_id || ':' || c.received_on, c.organization_id, c.received_on,
       'income', cat.name, count(*) || case when count(*) = 1 then ' gift' else ' gifts' end,
       sum(c.amount), null, null, max(c.created_at), null, null, null, 'giving', c.category_id
from contributions c
join contribution_categories cat on cat.id = c.category_id and cat.organization_id = c.organization_id
where c.voided_at is null
group by c.organization_id, c.received_on, c.category_id, cat.name;

-- Platform-operator billing history: one row per verified payment, trial
-- extension or cancellation. organizations holds only the current state, so this
-- is the only record of which months were paid for, with what reference, by whom.
create table if not exists subscription_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  event_type text not null check (event_type in ('payment', 'trial_extension', 'cancellation')),
  months integer,                   -- payment only
  days integer,                     -- trial_extension only
  period_start timestamptz,
  period_end timestamptz,
  amount numeric(12,2) check (amount >= 0),
  reference text,
  note text,
  actor_id uuid references users(id) on delete set null,
  actor_email text,                 -- kept if the user is later removed; null = CLI
  created_at timestamptz not null default now()
);

create index if not exists idx_subscription_events_org on subscription_events(organization_id, created_at desc);
