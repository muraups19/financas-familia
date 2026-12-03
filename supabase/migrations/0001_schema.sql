-- =====================================================================
-- Finanças da Família — schema (Supabase / PostgreSQL 15+)
-- Money = bigint cents. Dates = date. Every row belongs to a household.
-- Clients get SELECT through RLS; ALL writes go through the RPC functions
-- (0002_functions.sql), which validate input and run atomically.
-- =====================================================================
create schema if not exists private;

create table public.households (
  id bigint generated always as identity primary key,
  name text not null check (length(name) between 1 and 60),
  created_at timestamptz not null default now()
);

-- one household per auth user
create table public.household_members (
  household_id bigint not null references public.households(id) on delete cascade,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  name text not null check (length(name) between 1 and 60),
  email text,
  created_at timestamptz not null default now(),
  primary key (household_id, user_id)
);

create table public.household_invites (
  code text primary key,
  household_id bigint not null references public.households(id) on delete cascade,
  created_by uuid not null,
  expires_at timestamptz not null,
  used_by uuid,
  created_at timestamptz not null default now()
);

-- People are family members (not necessarily app users).
create table public.people (
  id bigint generated always as identity primary key,
  household_id bigint not null references public.households(id) on delete cascade,
  name text not null check (length(name) between 1 and 60),
  avatar text check (length(avatar) <= 8),
  color text not null default '#2563eb' check (color ~ '^#[0-9a-f]{6}$'),
  description text check (length(description) <= 240),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, household_id)
);

-- Ownership (owner_person_id) and usage (account_users) are independent.
create table public.accounts (
  id bigint generated always as identity primary key,
  household_id bigint not null references public.households(id) on delete cascade,
  institution text not null check (length(institution) between 1 and 60),
  name text not null check (length(name) between 1 and 60),
  type text not null check (type in ('checking','savings','digital_wallet','cash','investment','other')),
  owner_person_id bigint,
  usage_mode text not null default 'none' check (usage_mode in ('exclusive','shared','none')),
  initial_balance bigint not null default 0,
  initial_balance_date date not null,
  color text not null default '#2563eb' check (color ~ '^#[0-9a-f]{6}$'),
  icon text check (length(icon) <= 8),
  active boolean not null default true,
  external_provider text, -- reserved: Open Finance
  external_id text,
  created_at timestamptz not null default now(),
  unique (id, household_id),
  foreign key (owner_person_id, household_id) references public.people(id, household_id)
);

create table public.account_users (
  household_id bigint not null references public.households(id) on delete cascade,
  account_id bigint not null,
  person_id bigint not null,
  is_default boolean not null default false,
  primary key (account_id, person_id),
  foreign key (account_id, household_id) references public.accounts(id, household_id) on delete cascade,
  foreign key (person_id, household_id) references public.people(id, household_id)
);
create unique index account_users_one_default on public.account_users(account_id) where is_default;

create table public.categories (
  id bigint generated always as identity primary key,
  household_id bigint not null references public.households(id) on delete cascade,
  name text not null check (length(name) between 1 and 50),
  kind text not null check (kind in ('income','expense')),
  color text not null default '#64748b' check (color ~ '^#[0-9a-f]{6}$'),
  icon text check (length(icon) <= 8),
  active boolean not null default true,
  unique (household_id, kind, name),
  unique (id, household_id)
);

create table public.series (
  id bigint generated always as identity primary key,
  household_id bigint not null references public.households(id) on delete cascade,
  frequency text not null check (frequency in ('weekly','monthly','yearly')),
  occurrences int not null check (occurrences between 1 and 60),
  created_at timestamptz not null default now(),
  unique (id, household_id)
);

create table public.transfers (
  id bigint generated always as identity primary key,
  household_id bigint not null references public.households(id) on delete cascade,
  purpose text not null check (purpose in ('internal','between_people','expense_coverage','reimbursement','general')),
  from_account_id bigint not null,
  to_account_id bigint not null,
  amount bigint not null check (amount > 0),
  date date not null,
  description text not null check (length(description) <= 120),
  responsible_person_id bigint, -- who sent / funded
  beneficiary_person_id bigint, -- whose expenses / who receives
  notes text check (length(notes) <= 500),
  status text not null default 'confirmed' check (status in ('pending','confirmed','cancelled')),
  series_id bigint references public.series(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (from_account_id <> to_account_id),
  unique (id, household_id),
  foreign key (from_account_id, household_id) references public.accounts(id, household_id),
  foreign key (to_account_id, household_id) references public.accounts(id, household_id),
  foreign key (responsible_person_id, household_id) references public.people(id, household_id),
  foreign key (beneficiary_person_id, household_id) references public.people(id, household_id)
);
create index transfers_hh_date on public.transfers(household_id, date);

create table public.credit_cards (
  id bigint generated always as identity primary key,
  household_id bigint not null references public.households(id) on delete cascade,
  name text not null check (length(name) between 1 and 60),
  institution text not null check (length(institution) between 1 and 60),
  owner_person_id bigint,
  default_user_person_id bigint,
  account_id bigint not null,
  credit_limit bigint not null check (credit_limit >= 0),
  closing_day int not null check (closing_day between 1 and 31),
  due_day int not null check (due_day between 1 and 31),
  color text not null default '#111827' check (color ~ '^#[0-9a-f]{6}$'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (closing_day <> due_day),
  unique (id, household_id),
  foreign key (account_id, household_id) references public.accounts(id, household_id),
  foreign key (owner_person_id, household_id) references public.people(id, household_id),
  foreign key (default_user_person_id, household_id) references public.people(id, household_id)
);

create table public.card_invoices (
  id bigint generated always as identity primary key,
  household_id bigint not null references public.households(id) on delete cascade,
  card_id bigint not null,
  reference_month text not null check (reference_month ~ '^\d{4}-\d{2}$'),
  closing_date date not null,
  due_date date not null,
  unique (card_id, reference_month),
  unique (id, household_id),
  foreign key (card_id, household_id) references public.credit_cards(id, household_id) on delete cascade
);

create table public.card_purchases (
  id bigint generated always as identity primary key,
  household_id bigint not null references public.households(id) on delete cascade,
  card_id bigint not null,
  description text not null check (length(description) between 1 and 120),
  total_amount bigint not null check (total_amount > 0),
  installments_count int not null check (installments_count between 1 and 48),
  purchase_date date not null,
  category_id bigint,
  responsible_person_id bigint,
  notes text check (length(notes) <= 500),
  status text not null default 'confirmed' check (status in ('confirmed','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, household_id),
  foreign key (card_id, household_id) references public.credit_cards(id, household_id),
  foreign key (category_id, household_id) references public.categories(id, household_id),
  foreign key (responsible_person_id, household_id) references public.people(id, household_id)
);

create table public.card_installments (
  id bigint generated always as identity primary key,
  household_id bigint not null references public.households(id) on delete cascade,
  purchase_id bigint not null,
  invoice_id bigint not null,
  number int not null check (number >= 1),
  amount bigint not null check (amount > 0),
  unique (purchase_id, number),
  foreign key (purchase_id, household_id) references public.card_purchases(id, household_id) on delete cascade,
  foreign key (invoice_id, household_id) references public.card_invoices(id, household_id)
);
create index card_installments_invoice on public.card_installments(invoice_id);

-- Ledger rows that move money in a bank account.
create table public.transactions (
  id bigint generated always as identity primary key,
  household_id bigint not null references public.households(id) on delete cascade,
  kind text not null check (kind in ('income','expense','transfer_out','transfer_in','card_payment')),
  account_id bigint not null,
  amount bigint not null check (amount > 0),
  date date not null,
  description text not null check (length(description) between 1 and 160),
  category_id bigint,
  responsible_person_id bigint,
  notes text check (length(notes) <= 500),
  status text not null default 'confirmed' check (status in ('pending','confirmed','cancelled')),
  transfer_id bigint,
  invoice_id bigint,
  series_id bigint references public.series(id) on delete set null,
  external_id text, -- reserved: Open Finance
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind in ('transfer_out','transfer_in')) = (transfer_id is not null)),
  check ((kind = 'card_payment') = (invoice_id is not null)),
  check (kind in ('income','expense') or category_id is null),
  foreign key (account_id, household_id) references public.accounts(id, household_id),
  foreign key (category_id, household_id) references public.categories(id, household_id),
  foreign key (responsible_person_id, household_id) references public.people(id, household_id),
  foreign key (transfer_id, household_id) references public.transfers(id, household_id) on delete cascade,
  foreign key (invoice_id, household_id) references public.card_invoices(id, household_id)
);
create index transactions_hh_date on public.transactions(household_id, date);
create index transactions_account on public.transactions(account_id, date);
create unique index transactions_transfer_leg on public.transactions(transfer_id, kind) where transfer_id is not null;

create table public.settlement_adjustments (
  id bigint generated always as identity primary key,
  household_id bigint not null references public.households(id) on delete cascade,
  debtor_person_id bigint not null,
  creditor_person_id bigint not null,
  amount bigint not null check (amount > 0),
  date date not null,
  notes text check (length(notes) <= 500),
  created_at timestamptz not null default now(),
  check (debtor_person_id <> creditor_person_id),
  foreign key (debtor_person_id, household_id) references public.people(id, household_id),
  foreign key (creditor_person_id, household_id) references public.people(id, household_id)
);

-- ---------------------------------------------------------------------
-- Current user's household
-- ---------------------------------------------------------------------
create function private.hh() returns bigint
language sql stable security definer set search_path = '' as $$
  select household_id from public.household_members where user_id = auth.uid()
$$;

-- ---------------------------------------------------------------------
-- Row level security: read-only access to your own household.
-- No INSERT/UPDATE/DELETE grants: writes only via RPC functions.
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['households','household_members','household_invites','people','accounts','account_users','categories','series',
    'transfers','credit_cards','card_invoices','card_purchases','card_installments','transactions','settlement_adjustments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated, public', t);
    execute format('grant select on public.%I to authenticated', t);
    if t = 'households' then
      execute format('create policy own_household on public.%I for select to authenticated using (id = private.hh())', t);
    else
      execute format('create policy own_household on public.%I for select to authenticated using (household_id = private.hh())', t);
    end if;
  end loop;
end $$;

grant usage on schema private to authenticated;
grant execute on function private.hh() to authenticated;

/*
 * Unified economic flow view — the ONLY source for income/expense figures.
 *  - bank income/expense rows count on their own date
 *  - card purchases count per installment on the invoice DUE date (cash basis)
 *  - transfers and card invoice payments are never income/expense
 */
create view private.v_flows as
  select t.household_id, 'tx'::text as source, t.id as ref_id, t.kind, t.account_id,
         null::bigint as card_id, t.account_id as via_account_id, t.date, t.amount,
         t.category_id, t.responsible_person_id as person_id, t.status,
         t.description, a.owner_person_id as funder_person_id
    from public.transactions t join public.accounts a on a.id = t.account_id
   where t.kind in ('income','expense')
  union all
  select p.household_id, 'installment', i.id, 'expense', null,
         p.card_id, c.account_id, inv.due_date, i.amount,
         p.category_id, p.responsible_person_id, p.status,
         p.description || case when p.installments_count > 1 then ' (' || i.number || '/' || p.installments_count || ')' else '' end,
         c.owner_person_id
    from public.card_installments i
    join public.card_purchases p on p.id = i.purchase_id
    join public.card_invoices inv on inv.id = i.invoice_id
    join public.credit_cards c on c.id = p.card_id;
