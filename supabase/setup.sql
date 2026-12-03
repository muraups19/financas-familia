-- Finanças da Família — setup completo do banco (gerado por `npm run sql:bundle`; não edite à mão).
-- Cole TUDO no Supabase → SQL Editor → Run, uma única vez, num projeto novo.
-- Atualizações futuras: rode apenas as migrações novas de supabase/migrations/.

-- >>>>>>>>>> 0001_schema.sql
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

-- >>>>>>>>>> 0002_helpers.sql
-- =====================================================================
-- Internal helpers (schema private, not exposed through the API)
-- =====================================================================

-- Errors: message is shown to the user; hint carries the field name for forms.
create function private.err(msg text, field text default null) returns void
language plpgsql as $$
begin
  raise exception using errcode = 'P0001', message = msg, hint = coalesce(field, '');
end $$;

create function private.require_hh() returns bigint
language plpgsql stable security definer set search_path = '' as $$
declare v bigint;
begin
  if auth.uid() is null then perform private.err('Sessão expirada. Entre novamente.'); end if;
  select household_id into v from public.household_members where user_id = auth.uid();
  if v is null then perform private.err('Crie ou entre em uma família primeiro.'); end if;
  return v;
end $$;

-- Brazil-based family app: "today" follows São Paulo time, not UTC.
create function private.today() returns date
language sql stable as $$ select (now() at time zone 'America/Sao_Paulo')::date $$;

-- ---------- JSON input readers (validate + coerce) ----------
create function private.j_text(p jsonb, k text, req boolean default false, maxlen int default 500) returns text
language plpgsql stable as $$
declare v text;
begin
  if p ? k and jsonb_typeof(p->k) not in ('string','null') then perform private.err('Texto inválido', k); end if;
  v := nullif(btrim(p->>k), '');
  if v is null and req then perform private.err('Campo obrigatório', k); end if;
  if length(v) > maxlen then perform private.err(format('Máximo de %s caracteres', maxlen), k); end if;
  return v;
end $$;

create function private.j_num(p jsonb, k text) returns numeric
language plpgsql stable as $$
begin
  if not p ? k or jsonb_typeof(p->k) = 'null' or p->>k = '' then return null; end if;
  if jsonb_typeof(p->k) = 'number' then return (p->>k)::numeric; end if;
  if jsonb_typeof(p->k) = 'string' and p->>k ~ '^-?\d+$' then return (p->>k)::numeric; end if;
  perform private.err('Número inválido', k);
  return null;
end $$;

create function private.j_id(p jsonb, k text, req boolean default false) returns bigint
language plpgsql stable as $$
declare v numeric := private.j_num(p, k);
begin
  if v is null then
    if req then perform private.err('Campo obrigatório', k); end if;
    return null;
  end if;
  if v <> trunc(v) or v <= 0 then perform private.err('Identificador inválido', k); end if;
  return v::bigint;
end $$;

create function private.j_int(p jsonb, k text, req boolean default false, minv int default null, maxv int default null, fallback int default null) returns int
language plpgsql stable as $$
declare v numeric := private.j_num(p, k);
begin
  if v is null then
    if fallback is not null then return fallback; end if;
    if req then perform private.err('Campo obrigatório', k); end if;
    return null;
  end if;
  if v <> trunc(v) then perform private.err('Número inteiro inválido', k); end if;
  if minv is not null and v < minv then perform private.err(format('Mínimo %s', minv), k); end if;
  if maxv is not null and v > maxv then perform private.err(format('Máximo %s', maxv), k); end if;
  return v::int;
end $$;

-- money in integer cents
create function private.j_cents(p jsonb, k text, req boolean default false, positive boolean default false, allow_negative boolean default false, fallback bigint default null) returns bigint
language plpgsql stable as $$
declare v numeric;
begin
  if not p ? k or jsonb_typeof(p->k) = 'null' or p->>k = '' then
    if fallback is not null then return fallback; end if;
    if req then perform private.err('Informe um valor', k); end if;
    return null;
  end if;
  if jsonb_typeof(p->k) <> 'number' then perform private.err('Valor inválido', k); end if;
  v := (p->>k)::numeric;
  if v <> trunc(v) then perform private.err('Valor inválido', k); end if;
  if positive and v <= 0 then perform private.err('O valor deve ser maior que zero', k); end if;
  if not positive and not allow_negative and v < 0 then perform private.err('O valor não pode ser negativo', k); end if;
  if abs(v) > 1e13 then perform private.err('Valor muito alto', k); end if;
  return v::bigint;
end $$;

create function private.j_date(p jsonb, k text, req boolean default false) returns date
language plpgsql stable as $$
declare s text := nullif(p->>k, '');
begin
  if s is null then
    if req then perform private.err('Informe uma data', k); end if;
    return null;
  end if;
  if s !~ '^\d{4}-\d{2}-\d{2}$' then perform private.err('Data inválida', k); end if;
  begin
    return s::date;
  exception when others then
    perform private.err('Data inválida', k);
  end;
  return null;
end $$;

create function private.j_enum(p jsonb, k text, vals text[], req boolean default false, fallback text default null) returns text
language plpgsql stable as $$
declare s text := nullif(p->>k, '');
begin
  if s is null then
    if fallback is not null then return fallback; end if;
    if req then perform private.err('Campo obrigatório', k); end if;
    return null;
  end if;
  if not s = any(vals) then perform private.err('Opção inválida', k); end if;
  return s;
end $$;

create function private.j_bool(p jsonb, k text, fallback boolean) returns boolean
language plpgsql stable as $$
begin
  if not p ? k or jsonb_typeof(p->k) = 'null' then return fallback; end if;
  if jsonb_typeof(p->k) <> 'boolean' then perform private.err('Valor inválido', k); end if;
  return (p->>k)::boolean;
end $$;

create function private.j_color(p jsonb, k text, fallback text) returns text
language plpgsql stable as $$
declare s text := nullif(p->>k, '');
begin
  if s is null then return fallback; end if;
  if s !~ '^#[0-9a-fA-F]{6}$' then perform private.err('Cor inválida', k); end if;
  return lower(s);
end $$;

create function private.j_ids(p jsonb, k text) returns bigint[]
language plpgsql stable as $$
declare out bigint[] := '{}'; e jsonb;
begin
  if not p ? k or jsonb_typeof(p->k) = 'null' then return out; end if;
  if jsonb_typeof(p->k) <> 'array' then perform private.err('Lista inválida', k); end if;
  for e in select * from jsonb_array_elements(p->k) loop
    if jsonb_typeof(e) <> 'number' or (e::text)::numeric <= 0 or (e::text)::numeric <> trunc((e::text)::numeric) then perform private.err('Lista inválida', k); end if;
    if not (e::text)::bigint = any(out) then out := out || (e::text)::bigint; end if;
  end loop;
  return out;
end $$;

-- ---------- ownership checks ----------
create function private.check_person(hh bigint, pid bigint) returns void
language plpgsql stable as $$
begin
  if pid is not null and not exists (select 1 from public.people where id = pid and household_id = hh) then
    perform private.err('Pessoa não encontrada');
  end if;
end $$;

create function private.check_category(hh bigint, cid bigint, k text) returns void
language plpgsql stable as $$
declare ck text;
begin
  if cid is null then return; end if;
  select kind into ck from public.categories where id = cid and household_id = hh;
  if ck is null then perform private.err('Categoria não encontrada'); end if;
  if ck <> k then perform private.err(case when k = 'income' then 'Selecione uma categoria de receita.' else 'Selecione uma categoria de despesa.' end, 'categoryId'); end if;
end $$;

create function private.active_account(hh bigint, aid bigint) returns public.accounts
language plpgsql stable as $$
declare a public.accounts;
begin
  select * into a from public.accounts where id = aid and household_id = hh;
  if not found then perform private.err('Conta não encontrada'); end if;
  if not a.active then perform private.err(format('A conta "%s" está inativa.', a.name)); end if;
  return a;
end $$;

create function private.check_account(hh bigint, aid bigint) returns void
language plpgsql stable as $$
begin
  if not exists (select 1 from public.accounts where id = aid and household_id = hh) then perform private.err('Conta não encontrada'); end if;
end $$;

create function private.check_date_after_opening(aid bigint, d date) returns void
language plpgsql stable as $$
declare a record;
begin
  select initial_balance_date, name into a from public.accounts where id = aid;
  if a.initial_balance_date is not null and d < a.initial_balance_date then
    perform private.err(format('A data é anterior à data do saldo inicial da conta "%s" (%s).', a.name, to_char(a.initial_balance_date, 'DD/MM/YYYY')), 'date');
  end if;
end $$;

-- ---------- dates ----------
-- make_date with month overflow normalisation and day clamped to month length
create function private.mkdate(y int, m int, d int) returns date
language plpgsql immutable as $$
declare yy int := y + floor((m - 1)::numeric / 12)::int; mm int := (((m - 1) % 12) + 12) % 12 + 1; first date; last int;
begin
  first := make_date(yy, mm, 1);
  last := extract(day from (first + interval '1 month' - interval '1 day'))::int;
  return first + (least(d, last) - 1);
end $$;

create function private.add_months(dt date, n int, dday int default null) returns date
language sql immutable as $$
  select private.mkdate(extract(year from dt)::int, extract(month from dt)::int + n, coalesce(dday, extract(day from dt)::int))
$$;

create function private.ym(d date) returns text language sql immutable as $$ select to_char(d, 'YYYY-MM') $$;

-- ---------- credit card billing cycle (mirrors shared/billing.ts) ----------
-- Invoice is identified by its due month. Closing = closing_day of the due month when
-- closing_day < due_day, otherwise of the previous month. A purchase belongs to the first
-- invoice whose closing date is AFTER the purchase date.
create type private.invoice_period as (reference_month text, closing_date date, due_date date);

create function private.invoice_for_month(closing_day int, due_day int, ref date) returns private.invoice_period
language plpgsql immutable as $$
declare y int := extract(year from ref)::int; m int := extract(month from ref)::int; r private.invoice_period;
begin
  r.reference_month := to_char(make_date(y, m, 1), 'YYYY-MM');
  r.due_date := private.mkdate(y, m, due_day);
  r.closing_date := case when closing_day < due_day then private.mkdate(y, m, closing_day) else private.mkdate(y, m - 1, closing_day) end;
  return r;
end $$;

create function private.invoice_for_purchase(closing_day int, due_day int, pdate date) returns private.invoice_period
language plpgsql immutable as $$
declare ref date := date_trunc('month', pdate)::date; r private.invoice_period;
begin
  for i in 0..2 loop
    r := private.invoice_for_month(closing_day, due_day, ref);
    if r.closing_date > pdate then return r; end if;
    ref := (ref + interval '1 month')::date;
  end loop;
  return private.invoice_for_month(closing_day, due_day, ref);
end $$;

create function private.invoice_status(closing date, due date, total bigint, paid bigint, today date) returns text
language sql immutable as $$
  select case
    when total > 0 and paid >= total then 'paid'
    when today < closing then case when total = 0 then 'empty' else 'open' end
    when total = 0 then case when paid > 0 then 'paid' else 'empty' end
    when today > due then 'overdue'
    else 'closed' end
$$;

create function private.ensure_invoice(hh bigint, card bigint, p private.invoice_period) returns bigint
language plpgsql as $$
declare v bigint;
begin
  select id into v from public.card_invoices where card_id = card and reference_month = p.reference_month;
  if v is null then
    insert into public.card_invoices (household_id, card_id, reference_month, closing_date, due_date)
    values (hh, card, p.reference_month, p.closing_date, p.due_date) returning id into v;
  end if;
  return v;
end $$;

-- ---------- recurrence ----------
create function private.occurrence_date(start date, freq text, i int) returns date
language sql immutable as $$
  select case freq
    when 'weekly' then start + 7 * i
    when 'monthly' then private.add_months(start, i)
    else private.add_months(start, 12 * i) end
$$;

-- Future occurrences start as pending; past/today ones inherit the chosen status.
create function private.occurrence_status(base text, d date, i int) returns text
language sql stable as $$
  select case when i = 0 or base = 'cancelled' then base when d > private.today() then 'pending' else base end
$$;

-- recurrence: {frequency, occurrences} or null
create function private.parse_recurrence(p jsonb, out freq text, out n int) returns record
language plpgsql stable as $$
declare r jsonb := p->'recurrence';
begin
  if r is null or jsonb_typeof(r) <> 'object' then freq := null; n := 1; return; end if;
  freq := private.j_enum(r, 'frequency', array['weekly','monthly','yearly'], true);
  n := private.j_int(r, 'occurrences', true, 2, 60);
end $$;

-- signed effect of a ledger row on its account balance
create function private.signed(kind text, amount bigint) returns bigint
language sql immutable as $$ select case when kind in ('income','transfer_in') then amount else -amount end $$;

-- Balance = initial balance + confirmed rows up to as_of. Projected adds pending rows (all dates).
create function private.balance(aid bigint, as_of date default 'infinity') returns bigint
language sql stable as $$
  select a.initial_balance + coalesce((select sum(private.signed(t.kind, t.amount)) from public.transactions t
     where t.account_id = a.id and t.status = 'confirmed' and t.date <= as_of), 0)
  from public.accounts a where a.id = aid
$$;
create function private.projected(aid bigint) returns bigint
language sql stable as $$
  select private.balance(aid) + coalesce((select sum(private.signed(t.kind, t.amount)) from public.transactions t
     where t.account_id = aid and t.status = 'pending'), 0)
$$;

-- Filtered economic flows (see v_flows). person = 0 means "no person assigned".
create function private.flows(hh bigint, d_from date, d_to date, person bigint default null, account bigint default null, category bigint default null, st text default 'confirmed')
returns setof private.v_flows
language sql stable as $$
  select * from private.v_flows f
   where f.household_id = hh and f.status = st
     and (d_from is null or f.date >= d_from) and (d_to is null or f.date <= d_to)
     and (person is null or (person = 0 and f.person_id is null) or f.person_id = person)
     and (account is null or f.via_account_id = account)
     and (category is null or f.category_id = category)
$$;

create function private.fk_guard(msg text) returns void language plpgsql as $$ begin perform private.err(msg); end $$;

-- >>>>>>>>>> 0003_write_api.sql
-- =====================================================================
-- Write API (RPC). Every function: SECURITY DEFINER, derives the household
-- from auth.uid(), validates input, runs atomically (one transaction per call).
-- =====================================================================

-- ---------- household ----------
create function public.create_household(p jsonb) returns bigint
language plpgsql security definer set search_path = public, private as $$
declare hh bigint; v_name text; v_member text;
begin
  if auth.uid() is null then perform private.err('Sessão expirada. Entre novamente.'); end if;
  if exists (select 1 from household_members where user_id = auth.uid()) then perform private.err('Você já participa de uma família.'); end if;
  v_member := private.j_text(p, 'name', true, 60);
  v_name := coalesce(private.j_text(p, 'householdName', false, 60), 'Família de ' || split_part(v_member, ' ', 1));
  insert into households (name) values (v_name) returning id into hh;
  insert into household_members (household_id, user_id, name, email)
    values (hh, auth.uid(), v_member, (select email from auth.users where id = auth.uid()));
  insert into categories (household_id, name, kind, color, icon) values
    (hh, 'Salário', 'income', '#16a34a', '💼'), (hh, 'Reembolsos', 'income', '#0d9488', '↩️'),
    (hh, 'Juros e rendimentos', 'income', '#0891b2', '📈'), (hh, 'Transferências de terceiros', 'income', '#2563eb', '🤝'),
    (hh, 'Outras receitas', 'income', '#64748b', '➕'), (hh, 'Alimentação', 'expense', '#ea580c', '🍽️'),
    (hh, 'Moradia', 'expense', '#7c3aed', '🏠'), (hh, 'Transporte', 'expense', '#0284c7', '🚗'),
    (hh, 'Saúde', 'expense', '#e11d48', '🩺'), (hh, 'Compras', 'expense', '#db2777', '🛍️'),
    (hh, 'Educação', 'expense', '#4f46e5', '🎓'), (hh, 'Lazer', 'expense', '#ca8a04', '🎬'),
    (hh, 'Contas e serviços', 'expense', '#475569', '🧾'), (hh, 'Outras despesas', 'expense', '#78716c', '•');
  return hh;
end $$;

create function public.create_invite() returns text
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); v_code text;
begin
  v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into household_invites (code, household_id, created_by, expires_at) values (v_code, hh, auth.uid(), now() + interval '7 days');
  return v_code;
end $$;

create function public.join_household(p jsonb) returns bigint
language plpgsql security definer set search_path = public, private as $$
declare inv household_invites; v_code text; v_name text;
begin
  if auth.uid() is null then perform private.err('Sessão expirada. Entre novamente.'); end if;
  if exists (select 1 from household_members where user_id = auth.uid()) then perform private.err('Você já participa de uma família.'); end if;
  v_code := upper(private.j_text(p, 'code', true, 20));
  v_name := private.j_text(p, 'name', true, 60);
  select * into inv from household_invites where code = v_code for update;
  if not found or inv.used_by is not null or inv.expires_at < now() then perform private.err('Código de convite inválido ou expirado.', 'code'); end if;
  update household_invites set used_by = auth.uid() where code = v_code;
  insert into household_members (household_id, user_id, name, email)
    values (inv.household_id, auth.uid(), v_name, (select email from auth.users where id = auth.uid()));
  return inv.household_id;
end $$;

-- ---------- people ----------
create function public.save_person(p jsonb) returns bigint
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); v_id bigint := private.j_id(p, 'id'); cur people;
  v_name text; v_avatar text; v_color text; v_desc text; v_active boolean;
begin
  if v_id is not null then
    select * into cur from people where id = v_id and household_id = hh;
    if not found then perform private.err('Pessoa não encontrada'); end if;
  end if;
  v_name := private.j_text(p, 'name', true, 60);
  v_avatar := private.j_text(p, 'avatar', false, 8);
  v_color := private.j_color(p, 'color', coalesce(cur.color, '#2563eb'));
  v_desc := private.j_text(p, 'description', false, 240);
  v_active := private.j_bool(p, 'active', coalesce(cur.active, true));
  if v_id is null then
    insert into people (household_id, name, avatar, color, description, active) values (hh, v_name, v_avatar, v_color, v_desc, v_active) returning id into v_id;
  else
    update people set name = v_name, avatar = v_avatar, color = v_color, description = v_desc, active = v_active where id = v_id;
  end if;
  return v_id;
end $$;

create function public.delete_person(p_id bigint) returns void
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh();
begin
  if not exists (select 1 from people where id = p_id and household_id = hh) then perform private.err('Pessoa não encontrada'); end if;
  delete from people where id = p_id;
exception when foreign_key_violation then
  perform private.err('Esta pessoa possui contas ou lançamentos vinculados. Desative-a para preservar o histórico.');
end $$;

-- ---------- categories ----------
create function public.save_category(p jsonb) returns bigint
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); v_id bigint := private.j_id(p, 'id'); cur categories;
  v_name text; v_kind text; v_color text; v_icon text; v_active boolean;
begin
  if v_id is not null then
    select * into cur from categories where id = v_id and household_id = hh;
    if not found then perform private.err('Categoria não encontrada'); end if;
  end if;
  v_name := private.j_text(p, 'name', true, 50);
  v_kind := coalesce(cur.kind, private.j_enum(p, 'kind', array['income','expense'], true));
  v_color := private.j_color(p, 'color', coalesce(cur.color, '#64748b'));
  v_icon := private.j_text(p, 'icon', false, 8);
  v_active := private.j_bool(p, 'active', coalesce(cur.active, true));
  if v_id is null then
    insert into categories (household_id, name, kind, color, icon, active) values (hh, v_name, v_kind, v_color, v_icon, v_active) returning id into v_id;
  else
    update categories set name = v_name, color = v_color, icon = v_icon, active = v_active where id = v_id;
  end if;
  return v_id;
exception when unique_violation then
  perform private.err('Já existe uma categoria com esse nome.', 'name');
  return null;
end $$;

create function public.delete_category(p_id bigint) returns void
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh();
begin
  if not exists (select 1 from categories where id = p_id and household_id = hh) then perform private.err('Categoria não encontrada'); end if;
  delete from categories where id = p_id;
exception when foreign_key_violation then
  perform private.err('Esta categoria já foi usada em lançamentos. Desative-a para preservar o histórico.');
end $$;

-- ---------- accounts ----------
create function public.save_account(p jsonb) returns bigint
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); v_id bigint := private.j_id(p, 'id'); cur accounts;
  v_inst text; v_name text; v_type text; v_owner bigint; v_mode text; v_users bigint[]; v_default bigint;
  v_bal bigint; v_date date; v_color text; v_icon text; v_active boolean; v_earliest date; u bigint;
begin
  if v_id is not null then
    select * into cur from accounts where id = v_id and household_id = hh;
    if not found then perform private.err('Conta não encontrada'); end if;
  end if;
  v_inst := private.j_text(p, 'institution', true, 60);
  v_name := private.j_text(p, 'name', true, 60);
  v_type := private.j_enum(p, 'type', array['checking','savings','digital_wallet','cash','investment','other'], true);
  v_owner := private.j_id(p, 'ownerPersonId');
  v_mode := private.j_enum(p, 'usageMode', array['exclusive','shared','none'], false, 'none');
  v_users := private.j_ids(p, 'userIds');
  v_default := private.j_id(p, 'defaultUserId');
  v_bal := private.j_cents(p, 'initialBalance', false, false, true, 0);
  v_date := coalesce(private.j_date(p, 'initialBalanceDate'), cur.initial_balance_date, private.today());
  v_color := private.j_color(p, 'color', coalesce(cur.color, '#2563eb'));
  v_icon := private.j_text(p, 'icon', false, 8);
  v_active := private.j_bool(p, 'active', coalesce(cur.active, true));
  -- usage rules
  if v_mode = 'exclusive' and cardinality(v_users) <> 1 then perform private.err('Uso exclusivo exige exatamente uma pessoa usuária', 'userIds'); end if;
  if v_mode = 'shared' and cardinality(v_users) < 1 then perform private.err('Selecione ao menos uma pessoa usuária', 'userIds'); end if;
  if v_mode = 'none' then v_users := '{}'; v_default := null; end if;
  if v_mode = 'exclusive' then v_default := v_users[1]; end if;
  if v_default is not null and not v_default = any(v_users) then perform private.err('O usuário padrão deve estar entre os usuários', 'defaultUserId'); end if;
  perform private.check_person(hh, v_owner);
  foreach u in array v_users loop perform private.check_person(hh, u); end loop;

  if v_id is null then
    insert into accounts (household_id, institution, name, type, owner_person_id, usage_mode, initial_balance, initial_balance_date, color, icon, active)
    values (hh, v_inst, v_name, v_type, v_owner, v_mode, v_bal, v_date, v_color, v_icon, v_active) returning id into v_id;
  else
    select min(date) into v_earliest from transactions where account_id = v_id;
    if v_earliest is not null and v_date > v_earliest then
      perform private.err('A data do saldo inicial não pode ser posterior ao primeiro lançamento da conta.', 'initialBalanceDate');
    end if;
    update accounts set institution = v_inst, name = v_name, type = v_type, owner_person_id = v_owner, usage_mode = v_mode,
      initial_balance = v_bal, initial_balance_date = v_date, color = v_color, icon = v_icon, active = v_active where id = v_id;
  end if;
  delete from account_users where account_id = v_id;
  foreach u in array v_users loop
    insert into account_users (household_id, account_id, person_id, is_default) values (hh, v_id, u, u = v_default);
  end loop;
  return v_id;
end $$;

create function public.delete_account(p_id bigint) returns void
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh();
begin
  if not exists (select 1 from accounts where id = p_id and household_id = hh) then perform private.err('Conta não encontrada'); end if;
  delete from accounts where id = p_id;
exception when foreign_key_violation then
  perform private.err('Esta conta possui lançamentos, transferências ou cartões vinculados. Desative-a para preservar o histórico.');
end $$;

-- ---------- income / expense ----------
create function public.save_transaction(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); v_id bigint := private.j_id(p, 'id'); cur transactions;
  v_kind text; v_acc bigint; v_amount bigint; v_date date; v_desc text; v_cat bigint; v_person bigint; v_notes text; v_status text;
  v_scope text; rec record; v_series bigint; d date; ids bigint[] := '{}'; new_id bigint; o record;
begin
  if v_id is not null then
    select * into cur from transactions where id = v_id and household_id = hh;
    if not found then perform private.err('Lançamento não encontrado'); end if;
    if cur.transfer_id is not null then perform private.err('Este lançamento faz parte de uma transferência. Edite a transferência.'); end if;
    if cur.kind = 'card_payment' then perform private.err('Este lançamento é um pagamento de fatura. Gerencie-o pela fatura do cartão.'); end if;
  end if;
  v_kind := coalesce(cur.kind, private.j_enum(p, 'kind', array['income','expense'], true));
  v_acc := private.j_id(p, 'accountId', true);
  v_amount := private.j_cents(p, 'amount', true, true);
  v_date := private.j_date(p, 'date', true);
  v_desc := private.j_text(p, 'description', true, 120);
  v_cat := private.j_id(p, 'categoryId');
  v_person := private.j_id(p, 'responsiblePersonId');
  v_notes := private.j_text(p, 'notes', false, 500);
  v_status := private.j_enum(p, 'status', array['pending','confirmed','cancelled'], false, 'confirmed');
  v_scope := private.j_enum(p, 'scope', array['one','future'], false, 'one');
  if cur.id is null or cur.account_id <> v_acc then perform private.active_account(hh, v_acc); else perform private.check_account(hh, v_acc); end if;
  perform private.check_category(hh, v_cat, v_kind);
  perform private.check_person(hh, v_person);
  perform private.check_date_after_opening(v_acc, v_date);

  if v_id is null then
    select * into rec from private.parse_recurrence(p);
    if rec.freq is not null then insert into series (household_id, frequency, occurrences) values (hh, rec.freq, rec.n) returning id into v_series; end if;
    for i in 0..rec.n - 1 loop
      d := case when rec.freq is null then v_date else private.occurrence_date(v_date, rec.freq, i) end;
      insert into transactions (household_id, kind, account_id, amount, date, description, category_id, responsible_person_id, notes, status, series_id)
      values (hh, v_kind, v_acc, v_amount, d, v_desc, v_cat, v_person, v_notes, private.occurrence_status(v_status, d, i), v_series) returning id into new_id;
      ids := ids || new_id;
    end loop;
    return jsonb_build_object('ids', to_jsonb(ids));
  end if;

  update transactions set account_id = v_acc, amount = v_amount, date = v_date, description = v_desc, category_id = v_cat,
    responsible_person_id = v_person, notes = v_notes, status = v_status, updated_at = now() where id = v_id;
  if v_scope = 'future' and cur.series_id is not null then
    for o in select id, date from transactions where series_id = cur.series_id and date > cur.date and id <> v_id loop
      perform private.check_date_after_opening(v_acc, o.date);
      update transactions set account_id = v_acc, amount = v_amount, description = v_desc, category_id = v_cat,
        responsible_person_id = v_person, notes = v_notes, updated_at = now() where id = o.id;
    end loop;
  end if;
  return jsonb_build_object('ids', jsonb_build_array(v_id));
end $$;

create function private.editable_tx(hh bigint, p_id bigint) returns public.transactions
language plpgsql stable as $$
declare cur public.transactions;
begin
  select * into cur from public.transactions where id = p_id and household_id = hh;
  if not found then perform private.err('Lançamento não encontrado'); end if;
  if cur.transfer_id is not null then perform private.err('Este lançamento faz parte de uma transferência. Edite a transferência.'); end if;
  if cur.kind = 'card_payment' then perform private.err('Este lançamento é um pagamento de fatura. Gerencie-o pela fatura do cartão.'); end if;
  return cur;
end $$;

create function public.set_transaction_status(p_id bigint, p_status text) returns void
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh();
begin
  perform private.editable_tx(hh, p_id);
  if p_status is null or not p_status = any(array['pending','confirmed','cancelled']) then perform private.err('Status inválido'); end if;
  update transactions set status = p_status, updated_at = now() where id = p_id;
end $$;

create function public.delete_transaction(p_id bigint, p_scope text default 'one') returns int
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); cur transactions; n int;
begin
  cur := private.editable_tx(hh, p_id);
  if p_scope = 'future' and cur.series_id is not null then
    delete from transactions where series_id = cur.series_id and date >= cur.date and transfer_id is null;
  else
    delete from transactions where id = p_id;
  end if;
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- transfers ----------
-- One transfer owns exactly two legs (transfer_out / transfer_in) written only here.
create function private.write_legs(hh bigint, t public.transfers) returns void
language plpgsql as $$
begin
  delete from public.transactions where transfer_id = t.id;
  insert into public.transactions (household_id, kind, account_id, amount, date, description, responsible_person_id, notes, status, transfer_id, series_id)
  values (hh, 'transfer_out', t.from_account_id, t.amount, t.date, t.description, t.responsible_person_id, t.notes, t.status, t.id, t.series_id),
         (hh, 'transfer_in', t.to_account_id, t.amount, t.date, t.description, t.responsible_person_id, t.notes, t.status, t.id, t.series_id);
end $$;

create function public.save_transfer(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); v_id bigint := private.j_id(p, 'id'); cur transfers; t transfers;
  v_from bigint; v_to bigint; v_amount bigint; v_date date; v_desc text; v_purpose text; v_resp bigint; v_benef bigint; v_notes text; v_status text;
  v_scope text; rec record; v_series bigint; d date; ids bigint[] := '{}'; o record;
begin
  if v_id is not null then
    select * into cur from transfers where id = v_id and household_id = hh;
    if not found then perform private.err('Transferência não encontrada'); end if;
  end if;
  v_from := private.j_id(p, 'fromAccountId', true);
  v_to := private.j_id(p, 'toAccountId', true);
  v_amount := private.j_cents(p, 'amount', true, true);
  v_date := private.j_date(p, 'date', true);
  v_desc := coalesce(private.j_text(p, 'description', false, 120), 'Transferência');
  v_purpose := private.j_enum(p, 'purpose', array['internal','between_people','expense_coverage','reimbursement','general'], false, 'general');
  v_resp := private.j_id(p, 'responsiblePersonId');
  v_benef := private.j_id(p, 'beneficiaryPersonId');
  v_notes := private.j_text(p, 'notes', false, 500);
  v_status := private.j_enum(p, 'status', array['pending','confirmed','cancelled'], false, 'confirmed');
  v_scope := private.j_enum(p, 'scope', array['one','future'], false, 'one');
  if v_from = v_to then perform private.err('Escolha contas diferentes', 'toAccountId'); end if;
  if cur.id is null or cur.from_account_id <> v_from then perform private.active_account(hh, v_from); else perform private.check_account(hh, v_from); end if;
  if cur.id is null or cur.to_account_id <> v_to then perform private.active_account(hh, v_to); else perform private.check_account(hh, v_to); end if;
  perform private.check_date_after_opening(v_from, v_date);
  perform private.check_date_after_opening(v_to, v_date);
  perform private.check_person(hh, v_resp);
  perform private.check_person(hh, v_benef);
  if v_purpose = 'expense_coverage' and v_benef is null then perform private.err('Informe de quem são as despesas cobertas por esta transferência.', 'beneficiaryPersonId'); end if;
  if v_purpose = 'reimbursement' and (v_benef is null or v_resp is null) then perform private.err('Um reembolso precisa de quem paga (responsável) e de quem recebe (beneficiário).', 'beneficiaryPersonId'); end if;
  if v_benef is not null and v_benef = v_resp and v_purpose not in ('internal','general') then perform private.err('Responsável e beneficiário devem ser pessoas diferentes.', 'beneficiaryPersonId'); end if;

  if v_id is null then
    select * into rec from private.parse_recurrence(p);
    if rec.freq is not null then insert into series (household_id, frequency, occurrences) values (hh, rec.freq, rec.n) returning id into v_series; end if;
    for i in 0..rec.n - 1 loop
      d := case when rec.freq is null then v_date else private.occurrence_date(v_date, rec.freq, i) end;
      insert into transfers (household_id, purpose, from_account_id, to_account_id, amount, date, description, responsible_person_id, beneficiary_person_id, notes, status, series_id)
      values (hh, v_purpose, v_from, v_to, v_amount, d, v_desc, v_resp, v_benef, v_notes, private.occurrence_status(v_status, d, i), v_series)
      returning * into t;
      perform private.write_legs(hh, t);
      ids := ids || t.id;
    end loop;
    return jsonb_build_object('ids', to_jsonb(ids));
  end if;

  for o in select id, date, status from transfers
            where (v_scope = 'future' and cur.series_id is not null and series_id = cur.series_id and date >= cur.date) or id = v_id loop
    if o.id <> v_id then
      perform private.check_date_after_opening(v_from, o.date);
      perform private.check_date_after_opening(v_to, o.date);
    end if;
    update transfers set purpose = v_purpose, from_account_id = v_from, to_account_id = v_to, amount = v_amount,
      date = case when o.id = v_id then v_date else o.date end, description = v_desc, responsible_person_id = v_resp,
      beneficiary_person_id = v_benef, notes = v_notes, status = case when o.id = v_id then v_status else o.status end, updated_at = now()
    where id = o.id returning * into t;
    perform private.write_legs(hh, t);
  end loop;
  return jsonb_build_object('ids', jsonb_build_array(v_id));
end $$;

create function public.set_transfer_status(p_id bigint, p_status text) returns void
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh();
begin
  if not exists (select 1 from transfers where id = p_id and household_id = hh) then perform private.err('Transferência não encontrada'); end if;
  if p_status is null or not p_status = any(array['pending','confirmed','cancelled']) then perform private.err('Status inválido'); end if;
  update transfers set status = p_status, updated_at = now() where id = p_id;
  update transactions set status = p_status, updated_at = now() where transfer_id = p_id;
end $$;

create function public.delete_transfer(p_id bigint, p_scope text default 'one') returns int
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); cur transfers; n int;
begin
  select * into cur from transfers where id = p_id and household_id = hh;
  if not found then perform private.err('Transferência não encontrada'); end if;
  -- legs are removed by ON DELETE CASCADE
  if p_scope = 'future' and cur.series_id is not null then
    delete from transfers where series_id = cur.series_id and date >= cur.date;
  else
    delete from transfers where id = p_id;
  end if;
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- credit cards ----------
create function public.save_card(p jsonb) returns bigint
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); v_id bigint := private.j_id(p, 'id'); cur credit_cards;
  v_name text; v_inst text; v_owner bigint; v_user bigint; v_acc bigint; v_limit bigint; v_close int; v_due int; v_color text; v_active boolean;
begin
  if v_id is not null then
    select * into cur from credit_cards where id = v_id and household_id = hh;
    if not found then perform private.err('Cartão não encontrado'); end if;
  end if;
  v_name := private.j_text(p, 'name', true, 60);
  v_inst := private.j_text(p, 'institution', true, 60);
  v_owner := private.j_id(p, 'ownerPersonId');
  v_user := private.j_id(p, 'defaultUserPersonId');
  v_acc := private.j_id(p, 'accountId', true);
  v_limit := private.j_cents(p, 'creditLimit', true);
  v_close := private.j_int(p, 'closingDay', true, 1, 31);
  v_due := private.j_int(p, 'dueDay', true, 1, 31);
  v_color := private.j_color(p, 'color', coalesce(cur.color, '#111827'));
  v_active := private.j_bool(p, 'active', coalesce(cur.active, true));
  if v_close = v_due then perform private.err('O vencimento deve ser diferente do fechamento', 'dueDay'); end if;
  if cur.id is null or cur.account_id <> v_acc then perform private.active_account(hh, v_acc); end if;
  perform private.check_person(hh, v_owner);
  perform private.check_person(hh, v_user);
  if v_id is null then
    insert into credit_cards (household_id, name, institution, owner_person_id, default_user_person_id, account_id, credit_limit, closing_day, due_day, color, active)
    values (hh, v_name, v_inst, v_owner, v_user, v_acc, v_limit, v_close, v_due, v_color, v_active) returning id into v_id;
  else
    update credit_cards set name = v_name, institution = v_inst, owner_person_id = v_owner, default_user_person_id = v_user, account_id = v_acc,
      credit_limit = v_limit, closing_day = v_close, due_day = v_due, color = v_color, active = v_active where id = v_id;
  end if;
  return v_id;
end $$;

create function public.delete_card(p_id bigint) returns void
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh();
begin
  if not exists (select 1 from credit_cards where id = p_id and household_id = hh) then perform private.err('Cartão não encontrado'); end if;
  if exists (select 1 from card_purchases where card_id = p_id) then perform private.err('Este cartão possui compras registradas. Desative-o para preservar o histórico.'); end if;
  delete from credit_cards where id = p_id;
exception when foreign_key_violation then
  perform private.err('Este cartão possui compras registradas. Desative-o para preservar o histórico.');
end $$;

/*
 * Accounting rule (no double counting):
 *  - a purchase is an EXPENSE, recognised per installment on its invoice due date (v_flows)
 *  - paying an invoice creates a card_payment row: reduces the account balance, NOT an expense
 */
create function private.paid_installments(p_purchase bigint) returns int
language sql stable as $$
  select count(*)::int from public.card_installments i where i.purchase_id = p_purchase
    and exists (select 1 from public.transactions t where t.invoice_id = i.invoice_id and t.status = 'confirmed')
$$;

create function private.write_installments(hh bigint, pid bigint, c public.credit_cards, total bigint, n int, pdate date) returns void
language plpgsql as $$
declare first private.invoice_period; per private.invoice_period; base bigint := total / n; rest bigint := total - (total / n) * n; inv bigint;
begin
  delete from public.card_installments where purchase_id = pid;
  first := private.invoice_for_purchase(c.closing_day, c.due_day, pdate);
  for k in 0..n - 1 loop
    per := private.invoice_for_month(c.closing_day, c.due_day, private.add_months((first.reference_month || '-01')::date, k, 1));
    inv := private.ensure_invoice(hh, c.id, per);
    insert into public.card_installments (household_id, purchase_id, invoice_id, number, amount)
    values (hh, pid, inv, k + 1, case when k = 0 then base + rest else base end);
  end loop;
end $$;

create function public.save_purchase(p jsonb) returns bigint
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); v_id bigint := private.j_id(p, 'id'); cur card_purchases; c credit_cards;
  v_card bigint; v_desc text; v_total bigint; v_n int; v_date date; v_cat bigint; v_person bigint; v_notes text; changed boolean;
begin
  if v_id is not null then
    select * into cur from card_purchases where id = v_id and household_id = hh;
    if not found then perform private.err('Compra não encontrada'); end if;
  end if;
  v_card := private.j_id(p, 'cardId', true);
  v_desc := private.j_text(p, 'description', true, 120);
  v_total := private.j_cents(p, 'totalAmount', true, true);
  v_n := private.j_int(p, 'installmentsCount', false, 1, 48, 1);
  v_date := private.j_date(p, 'purchaseDate', true);
  v_cat := private.j_id(p, 'categoryId');
  v_person := private.j_id(p, 'responsiblePersonId');
  v_notes := private.j_text(p, 'notes', false, 500);
  if v_total < v_n then perform private.err('Valor insuficiente para o número de parcelas', 'totalAmount'); end if;
  select * into c from credit_cards where id = v_card and household_id = hh;
  if not found then perform private.err('Cartão não encontrado', 'cardId'); end if;
  perform private.check_category(hh, v_cat, 'expense');
  perform private.check_person(hh, v_person);
  if v_id is null then
    if not c.active then perform private.err('Este cartão está inativo.', 'cardId'); end if;
    insert into card_purchases (household_id, card_id, description, total_amount, installments_count, purchase_date, category_id, responsible_person_id, notes)
    values (hh, v_card, v_desc, v_total, v_n, v_date, v_cat, v_person, v_notes) returning id into v_id;
    perform private.write_installments(hh, v_id, c, v_total, v_n, v_date);
    return v_id;
  end if;
  changed := cur.card_id <> v_card or cur.total_amount <> v_total or cur.installments_count <> v_n or cur.purchase_date <> v_date;
  if changed and private.paid_installments(v_id) > 0 then
    perform private.err('Esta compra tem parcelas em faturas já pagas. Só é possível alterar descrição, categoria, responsável e observações.');
  end if;
  update card_purchases set card_id = v_card, description = v_desc, total_amount = v_total, installments_count = v_n, purchase_date = v_date,
    category_id = v_cat, responsible_person_id = v_person, notes = v_notes, updated_at = now() where id = v_id;
  if changed then perform private.write_installments(hh, v_id, c, v_total, v_n, v_date); end if;
  return v_id;
end $$;

create function public.set_purchase_status(p_id bigint, p_status text) returns void
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh();
begin
  if not exists (select 1 from card_purchases where id = p_id and household_id = hh) then perform private.err('Compra não encontrada'); end if;
  if p_status is null or not p_status = any(array['confirmed','cancelled']) then perform private.err('Status inválido'); end if;
  if p_status = 'cancelled' and private.paid_installments(p_id) > 0 then
    perform private.err('Esta compra tem parcelas em faturas já pagas e não pode ser cancelada. Registre o estorno como receita.');
  end if;
  update card_purchases set status = p_status, updated_at = now() where id = p_id;
end $$;

create function public.delete_purchase(p_id bigint) returns void
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh();
begin
  if not exists (select 1 from card_purchases where id = p_id and household_id = hh) then perform private.err('Compra não encontrada'); end if;
  if private.paid_installments(p_id) > 0 then perform private.err('Esta compra tem parcelas em faturas já pagas e não pode ser excluída.'); end if;
  delete from card_purchases where id = p_id;
end $$;

create function private.invoice_totals(inv bigint, out total bigint, out paid bigint) returns record
language sql stable as $$
  select (select coalesce(sum(i.amount), 0) from public.card_installments i join public.card_purchases p on p.id = i.purchase_id
           where i.invoice_id = inv and p.status = 'confirmed')::bigint,
         (select coalesce(sum(t.amount), 0) from public.transactions t where t.invoice_id = inv and t.status = 'confirmed')::bigint
$$;

create function public.pay_invoice(p_invoice bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); inv card_invoices; c credit_cards; tot record;
  v_acc bigint; v_amount bigint; v_date date; v_person bigint; v_notes text; v_id bigint;
begin
  select * into inv from card_invoices where id = p_invoice and household_id = hh for update;
  if not found then perform private.err('Fatura não encontrada'); end if;
  select * into c from credit_cards where id = inv.card_id;
  v_acc := coalesce(private.j_id(p, 'accountId'), c.account_id);
  v_amount := private.j_cents(p, 'amount', false, true);
  v_date := private.j_date(p, 'date', true);
  v_person := private.j_id(p, 'responsiblePersonId');
  v_notes := private.j_text(p, 'notes', false, 500);
  perform private.active_account(hh, v_acc);
  perform private.check_person(hh, v_person);
  perform private.check_date_after_opening(v_acc, v_date);
  tot := private.invoice_totals(p_invoice);
  v_amount := coalesce(v_amount, greatest(tot.total - tot.paid, 0));
  if v_amount <= 0 then perform private.err('Esta fatura não possui saldo a pagar.'); end if;
  if v_amount > tot.total - tot.paid then perform private.err('O pagamento excede o saldo em aberto da fatura.', 'amount'); end if;
  insert into transactions (household_id, kind, account_id, amount, date, description, responsible_person_id, notes, status, invoice_id)
  values (hh, 'card_payment', v_acc, v_amount, v_date,
    format('Pagamento fatura %s %s/%s', c.name, substr(inv.reference_month, 6, 2), substr(inv.reference_month, 1, 4)),
    v_person, v_notes, 'confirmed', p_invoice) returning id into v_id;
  return v_id;
end $$;

create function public.delete_payment(p_id bigint) returns void
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); k text;
begin
  select kind into k from transactions where id = p_id and household_id = hh;
  if k is null then perform private.err('Pagamento não encontrado'); end if;
  if k <> 'card_payment' then perform private.err('Este lançamento não é um pagamento de fatura.'); end if;
  delete from transactions where id = p_id;
end $$;

-- >>>>>>>>>> 0004_read_api.sql
-- =====================================================================
-- Read API (RPC). All income/expense figures come from private.flows()
-- (v_flows) so dashboard, reports, settlements and lists always agree.
-- =====================================================================

create function public.household_info() returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare hh bigint := private.hh();
begin
  if hh is null then return null; end if;
  return jsonb_build_object(
    'household', (select jsonb_build_object('id', id, 'name', name) from households where id = hh),
    'member', (select jsonb_build_object('name', name, 'email', email) from household_members where user_id = auth.uid()),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'email', email, 'isMe', user_id = auth.uid()) order by created_at), '[]') from household_members where household_id = hh));
end $$;

create function public.list_people() returns jsonb
language sql stable security definer set search_path = public, private as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'avatar', p.avatar, 'color', p.color, 'description', p.description, 'active', p.active,
    'ownedAccounts', (select count(*) from accounts a where a.owner_person_id = p.id),
    'usedAccounts', (select count(*) from account_users u where u.person_id = p.id)) order by p.active desc, p.name), '[]')
  from people p where p.household_id = private.require_hh()
$$;

create function public.list_categories() returns jsonb
language sql stable security definer set search_path = public, private as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'kind', kind, 'color', color, 'icon', icon, 'active', active) order by kind, name), '[]')
  from categories where household_id = private.require_hh()
$$;

create function public.list_accounts() returns jsonb
language sql stable security definer set search_path = public, private as $$
  with acc as (
    select a.*, coalesce((select jsonb_agg(jsonb_build_object('personId', u.person_id, 'isDefault', u.is_default) order by u.is_default desc, u.person_id)
                 from account_users u where u.account_id = a.id), '[]') as users
    from accounts a where a.household_id = private.require_hh())
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'institution', institution, 'name', name, 'type', type, 'ownerPersonId', owner_person_id, 'usageMode', usage_mode,
    'users', users,
    -- default user is a suggestion only (never enforced)
    'suggestedPersonId', case usage_mode when 'none' then null when 'exclusive' then users->0->'personId'
                          else (select e->'personId' from jsonb_array_elements(users) e where (e->>'isDefault')::boolean limit 1) end,
    'initialBalance', initial_balance, 'initialBalanceDate', initial_balance_date, 'color', color, 'icon', icon, 'active', active,
    'balance', private.balance(id), 'projectedBalance', private.projected(id),
    'transactionCount', (select count(*) from transactions t where t.account_id = acc.id)
  ) order by active desc, institution, name), '[]') from acc
$$;

create function private.invoices_json(hh bigint, card bigint default null) returns jsonb
language sql stable as $$
  with inv as (
    select i.*, (private.invoice_totals(i.id)).total as total, (private.invoice_totals(i.id)).paid as paid
    from public.card_invoices i where i.household_id = hh and (card is null or i.card_id = card))
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'cardId', card_id, 'referenceMonth', reference_month, 'closingDate', closing_date,
    'dueDate', due_date, 'total', total, 'paid', paid, 'remaining', greatest(total - paid, 0),
    'status', private.invoice_status(closing_date, due_date, total, paid, private.today())) order by due_date), '[]') from inv
$$;

create function public.list_invoices(p_card bigint default null) returns jsonb
language sql stable security definer set search_path = public, private as $$
  select private.invoices_json(private.require_hh(), p_card)
$$;

create function public.list_cards() returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); out jsonb := '[]'; c credit_cards; used bigint; cur private.invoice_period; ci jsonb;
begin
  for c in select * from credit_cards where household_id = hh order by active desc, name loop
    used := greatest(0,
      (select coalesce(sum(i.amount), 0) from card_installments i join card_purchases p on p.id = i.purchase_id where p.card_id = c.id and p.status = 'confirmed')
      - (select coalesce(sum(t.amount), 0) from transactions t join card_invoices inv on inv.id = t.invoice_id where inv.card_id = c.id and t.status = 'confirmed'));
    cur := private.invoice_for_purchase(c.closing_day, c.due_day, private.today());
    select e into ci from jsonb_array_elements(private.invoices_json(hh, c.id)) e where e->>'referenceMonth' = cur.reference_month;
    ci := coalesce(ci, jsonb_build_object('id', null, 'cardId', c.id, 'referenceMonth', cur.reference_month, 'closingDate', cur.closing_date,
      'dueDate', cur.due_date, 'total', 0, 'paid', 0, 'remaining', 0, 'status', 'empty'));
    out := out || jsonb_build_object('id', c.id, 'name', c.name, 'institution', c.institution, 'ownerPersonId', c.owner_person_id,
      'defaultUserPersonId', c.default_user_person_id, 'accountId', c.account_id, 'creditLimit', c.credit_limit, 'closingDay', c.closing_day,
      'dueDay', c.due_day, 'color', c.color, 'active', c.active, 'usedLimit', used, 'availableLimit', c.credit_limit - used, 'currentInvoice', ci);
  end loop;
  return out;
end $$;

create function public.invoice_detail(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); inv card_invoices; summary jsonb;
begin
  select * into inv from card_invoices where id = p_id and household_id = hh;
  if not found then perform private.err('Fatura não encontrada'); end if;
  select e into summary from jsonb_array_elements(private.invoices_json(hh, inv.card_id)) e where (e->>'id')::bigint = p_id;
  return summary || jsonb_build_object(
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'number', i.number, 'amount', i.amount, 'purchaseId', p.id, 'description', p.description,
       'purchaseDate', p.purchase_date, 'installmentsCount', p.installments_count, 'totalAmount', p.total_amount, 'categoryId', p.category_id,
       'personId', p.responsible_person_id, 'status', p.status) order by p.purchase_date, p.id), '[]')
       from card_installments i join card_purchases p on p.id = i.purchase_id where i.invoice_id = p_id),
    'payments', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'accountId', t.account_id, 'amount', t.amount, 'date', t.date, 'status', t.status,
       'personId', t.responsible_person_id, 'notes', t.notes) order by t.date), '[]') from transactions t where t.invoice_id = p_id));
end $$;

create function public.purchase_detail(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); p card_purchases;
begin
  select * into p from card_purchases where id = p_id and household_id = hh;
  if not found then perform private.err('Compra não encontrada'); end if;
  return jsonb_build_object('id', p.id, 'cardId', p.card_id, 'description', p.description, 'totalAmount', p.total_amount, 'installmentsCount', p.installments_count,
    'purchaseDate', p.purchase_date, 'categoryId', p.category_id, 'responsiblePersonId', p.responsible_person_id, 'notes', p.notes, 'status', p.status,
    'installments', (select coalesce(jsonb_agg(jsonb_build_object('number', i.number, 'amount', i.amount, 'referenceMonth', inv.reference_month,
       'dueDate', inv.due_date, 'invoiceId', inv.id) order by i.number), '[]')
       from card_installments i join card_invoices inv on inv.id = i.invoice_id where i.purchase_id = p_id));
end $$;

-- ---------- filters ----------
create type private.filt as (d_from date, d_to date, person bigint, account bigint, category bigint);

create function private.filters(p jsonb) returns private.filt
language plpgsql stable as $$
declare f private.filt; t date := private.today();
begin
  p := coalesce(p, '{}');
  f.d_from := coalesce(private.j_date(p, 'from'), date_trunc('month', t)::date);
  f.d_to := coalesce(private.j_date(p, 'to'), (date_trunc('month', t) + interval '1 month - 1 day')::date);
  -- personId = 0 → records with no assigned person
  f.person := case when p->>'personId' = '0' then 0 else private.j_id(p, 'personId') end;
  f.account := private.j_id(p, 'accountId');
  f.category := private.j_id(p, 'categoryId');
  if f.d_from > f.d_to then perform private.err('A data final deve ser posterior à inicial', 'to'); end if;
  return f;
end $$;

create function private.months_between(a date, b date) returns text[]
language sql immutable as $$
  select coalesce(array_agg(to_char(m, 'YYYY-MM') order by m), '{}')
  from generate_series(date_trunc('month', a), date_trunc('month', b), interval '1 month') m
$$;

create function private.totals(hh bigint, f private.filt, st text default 'confirmed') returns jsonb
language sql stable as $$
  select jsonb_build_object('income', coalesce(sum(amount) filter (where kind = 'income'), 0),
                            'expense', coalesce(sum(amount) filter (where kind = 'expense'), 0),
                            'result', coalesce(sum(amount) filter (where kind = 'income'), 0) - coalesce(sum(amount) filter (where kind = 'expense'), 0))
  from private.flows(hh, f.d_from, f.d_to, f.person, f.account, f.category, st)
$$;

create function private.monthly(hh bigint, f private.filt, months text[]) returns jsonb
language sql stable as $$
  with fl as (
    select to_char(date, 'YYYY-MM') as ym, kind, amount
    from private.flows(hh, (months[1] || '-01')::date, ((months[array_length(months, 1)] || '-01')::date + interval '1 month - 1 day')::date, f.person, f.account, f.category)),
  m as (select ym, ord from unnest(months) with ordinality as u(ym, ord))
  select coalesce(jsonb_agg(jsonb_build_object('month', m.ym, 'income', coalesce(x.income, 0), 'expense', coalesce(x.expense, 0),
    'result', coalesce(x.income, 0) - coalesce(x.expense, 0)) order by m.ord), '[]')
  from m left join (select ym, sum(amount) filter (where kind = 'income') as income, sum(amount) filter (where kind = 'expense') as expense from fl group by ym) x on x.ym = m.ym
$$;

-- month-end balances; null before an account existed
create function private.month_balances(hh bigint, months text[], ids bigint[]) returns jsonb
language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('accountId', a.id, 'values',
    (select jsonb_agg(case when to_char(a.initial_balance_date, 'YYYY-MM') > m.ym then null
       else private.balance(a.id, ((m.ym || '-01')::date + interval '1 month - 1 day')::date) end order by m.ord)
     from unnest(months) with ordinality as m(ym, ord))) order by a.id), '[]')
  from public.accounts a where a.household_id = hh and a.id = any(ids)
$$;

create function private.breakdown(hh bigint, f private.filt, grp text) returns jsonb
language sql stable as $$
  with x as (
    select case grp when 'person' then to_jsonb(fl.person_id) when 'funder' then to_jsonb(fl.funder_person_id)
                    when 'category' then to_jsonb(fl.category_id) when 'account' then to_jsonb(fl.via_account_id)
                    when 'bank' then to_jsonb(coalesce(a.institution, '—')) when 'card' then to_jsonb(fl.card_id) end as key,
           fl.kind, fl.amount
    from private.flows(hh, f.d_from, f.d_to, f.person, f.account, f.category) fl
    left join public.accounts a on a.id = fl.via_account_id
    where grp <> 'card' or fl.card_id is not null),
  g as (select key, coalesce(sum(amount) filter (where kind = 'income'), 0) as income, coalesce(sum(amount) filter (where kind = 'expense'), 0) as expense, count(*) as cnt
        from x group by key)
  select coalesce(jsonb_agg(jsonb_build_object('key', key, 'income', income, 'expense', expense, 'count', cnt) order by expense desc, income desc), '[]') from g
$$;

create function private.view_accounts(hh bigint, f private.filt) returns bigint[]
language sql stable as $$
  select case when f.account is not null then array[f.account]
    else (select coalesce(array_agg(id), '{}') from public.accounts where household_id = hh and (coalesce(f.person, 0) = 0 or owner_person_id = f.person)) end
$$;

-- ---------- movements (unified list) ----------
create function public.list_movements(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); d_from date := private.j_date(p, 'from'); d_to date := private.j_date(p, 'to');
  v_acc bigint := private.j_id(p, 'accountId'); v_person bigint := case when p->>'personId' = '0' then 0 else private.j_id(p, 'personId') end;
  v_cat bigint := private.j_id(p, 'categoryId');
  v_kind text := private.j_enum(p, 'kind', array['income','expense','transfer','card_payment','card_purchase']);
  v_status text := private.j_enum(p, 'status', array['pending','confirmed','cancelled']);
  v_q text := private.j_text(p, 'q', false, 80);
  v_limit int := private.j_int(p, 'limit', false, 1, 1000, 200); v_offset int := private.j_int(p, 'offset', false, 0, null, 0);
  items jsonb; n int; f private.filt;
begin
  with m as (
    select t.household_id, 'tx' as source, t.id, t.kind, t.account_id, null::bigint as counter_account_id, null::bigint as card_id,
           t.amount, t.date, t.description, t.category_id, t.responsible_person_id as person_id, null::bigint as beneficiary_person_id,
           t.notes, t.status, t.series_id, t.invoice_id, null::text as purpose, null::int as installments
      from transactions t where t.household_id = hh and t.transfer_id is null
    union all
    select tr.household_id, 'transfer', tr.id, 'transfer', tr.from_account_id, tr.to_account_id, null,
           tr.amount, tr.date, tr.description, null, tr.responsible_person_id, tr.beneficiary_person_id,
           tr.notes, tr.status, tr.series_id, null, tr.purpose, null
      from transfers tr where tr.household_id = hh
    union all
    select p2.household_id, 'purchase', p2.id, 'card_purchase', c.account_id, null, p2.card_id,
           p2.total_amount, p2.purchase_date, p2.description, p2.category_id, p2.responsible_person_id, null,
           p2.notes, p2.status, null, null, null, p2.installments_count
      from card_purchases p2 join credit_cards c on c.id = p2.card_id where p2.household_id = hh),
  sel as (
    select m.*, case when m.card_id is not null then c2.owner_person_id else a.owner_person_id end as funder
      from m left join accounts a on a.id = m.account_id left join credit_cards c2 on c2.id = m.card_id
     where (d_from is null or m.date >= d_from) and (d_to is null or m.date <= d_to)
       and (v_acc is null or m.account_id = v_acc or m.counter_account_id = v_acc)
       and (v_person is null or (v_person = 0 and m.person_id is null) or m.person_id = v_person)
       and (v_cat is null or m.category_id = v_cat)
       and (v_kind is null or m.kind = v_kind)
       and (v_status is null or m.status = v_status)
       and (v_q is null or m.description ilike '%' || v_q || '%' or m.notes ilike '%' || v_q || '%')
     order by m.date desc, m.source, m.id desc
     limit v_limit + 1 offset v_offset)
  select coalesce(jsonb_agg(jsonb_build_object('source', source, 'id', id, 'kind', kind, 'accountId', account_id, 'counterAccountId', counter_account_id,
           'cardId', card_id, 'amount', amount, 'date', date, 'description', description, 'categoryId', category_id, 'personId', person_id,
           'beneficiaryPersonId', beneficiary_person_id, 'funderPersonId', funder, 'notes', notes, 'status', status, 'seriesId', series_id,
           'invoiceId', invoice_id, 'purpose', purpose, 'installments', installments) order by date desc, source, id desc), '[]'), count(*)
    into items, n from sel;
  f := (d_from, d_to, v_person, v_acc, v_cat)::private.filt;
  if n > v_limit then items := items - v_limit; end if;
  return jsonb_build_object('items', items, 'hasMore', n > v_limit, 'totals', private.totals(hh, f));
end $$;

-- ---------- dashboard ----------
create function public.dashboard(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); f private.filt := private.filters(p); today date := private.today();
  ids bigint[]; as_of date; accs jsonb; months text[]; series jsonb; mb jsonb; evo jsonb; prev jsonb := null; pf private.filt; nf private.filt;
begin
  ids := private.view_accounts(hh, f);
  as_of := least(f.d_to, today);
  select coalesce(jsonb_agg(jsonb_build_object('accountId', id, 'balance', private.balance(id, as_of), 'projected', private.projected(id), 'active', active)), '[]')
    into accs from accounts where id = any(ids);
  months := private.months_between(f.d_from, f.d_to);
  if array_length(months, 1) >= 3 then months := months[greatest(1, array_length(months, 1) - 35):];
  else months := private.months_between(private.add_months(date_trunc('month', f.d_to)::date, -11, 1), f.d_to); end if;
  nf := (null, null, f.person, f.account, f.category)::private.filt;
  series := private.monthly(hh, nf, months);
  mb := private.month_balances(hh, months, ids);
  select jsonb_agg(s.e || jsonb_build_object('balance',
           (select coalesce(sum((b->'values'->>(s.ord::int - 1))::bigint), 0) from jsonb_array_elements(mb) b)) order by s.ord)
    into evo from jsonb_array_elements(series) with ordinality as s(e, ord);
  if array_length(private.months_between(f.d_from, f.d_to), 1) = 1 then
    pf := (private.add_months(f.d_from, -1, 1), (date_trunc('month', private.add_months(f.d_from, -1, 1)) + interval '1 month - 1 day')::date, f.person, f.account, f.category)::private.filt;
    prev := private.totals(hh, pf);
  end if;
  return jsonb_build_object(
    'filters', jsonb_build_object('from', f.d_from, 'to', f.d_to),
    'balance', jsonb_build_object('consolidated', (select coalesce(sum((a->>'balance')::bigint), 0) from jsonb_array_elements(accs) a),
                                  'projected', (select coalesce(sum((a->>'projected')::bigint), 0) from jsonb_array_elements(accs) a),
                                  'asOf', as_of, 'accounts', accs),
    'totals', private.totals(hh, f),
    'pending', private.totals(hh, f, 'pending'),
    'previous', prev,
    'byCategory', (select coalesce(jsonb_agg(e), '[]') from jsonb_array_elements(private.breakdown(hh, f, 'category')) e where (e->>'expense')::bigint > 0),
    'byPerson', (select coalesce(jsonb_agg(e), '[]') from jsonb_array_elements(private.breakdown(hh, f, 'person')) e where (e->>'expense')::bigint > 0),
    'byFunder', (select coalesce(jsonb_agg(e), '[]') from jsonb_array_elements(private.breakdown(hh, f, 'funder')) e where (e->>'expense')::bigint > 0),
    'evolution', coalesce(evo, '[]'),
    'upcomingInvoices', (select coalesce(jsonb_agg(e order by e->>'dueDate'), '[]') from (
        select e from jsonb_array_elements(private.invoices_json(hh)) e
        where e->>'status' not in ('paid','empty') and (e->>'dueDate')::date >= private.add_months(today, -2) limit 6) z),
    'topAccounts', (select coalesce(jsonb_agg(jsonb_build_object('accountId', account_id, 'count', cnt, 'total', total) order by total desc), '[]') from (
        select t.account_id, count(*) as cnt, sum(t.amount) as total from transactions t
        where t.household_id = hh and t.status = 'confirmed' and t.date between f.d_from and f.d_to
          and (f.account is null or t.account_id = f.account)
          and (f.person is null or (f.person = 0 and t.responsible_person_id is null) or t.responsible_person_id = f.person)
        group by t.account_id order by total desc limit 5) v));
end $$;

-- ---------- reports ----------
create function public.report_years(p jsonb) returns jsonb
language sql stable security definer set search_path = public, private as $$
  with hh as (select private.require_hh() as id), f as (select private.filters(p) as f),
  fl as (select extract(year from x.date)::int as y, x.kind, x.amount from hh, f, private.flows(hh.id, null, null, (f.f).person, (f.f).account, (f.f).category) x),
  tr as (select extract(year from date)::int as y, sum(amount) as total, count(*) as cnt from transfers, hh where household_id = hh.id and status = 'confirmed' group by 1),
  ys as (select y from fl union select y from tr union select extract(year from private.today())::int)
  select coalesce(jsonb_agg(jsonb_build_object('year', ys.y,
     'income', coalesce((select sum(amount) from fl where fl.y = ys.y and kind = 'income'), 0),
     'expense', coalesce((select sum(amount) from fl where fl.y = ys.y and kind = 'expense'), 0),
     'result', coalesce((select sum(case when kind = 'income' then amount else -amount end) from fl where fl.y = ys.y), 0),
     'transfers', coalesce((select total from tr where tr.y = ys.y), 0),
     'transferCount', coalesce((select cnt from tr where tr.y = ys.y), 0)) order by ys.y), '[]') from ys
$$;

create function public.report_annual(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); f private.filt := private.filters(p); yr int := private.j_int(p, 'year', true, 1900, 2200);
  cur jsonb; prev jsonb; mths text[]; pmths text[]; r private.filt; pr private.filt; cats jsonb; pcats jsonb;
begin
  select array_agg(format('%s-%s', yr, lpad(i::text, 2, '0'))), array_agg(format('%s-%s', yr - 1, lpad(i::text, 2, '0'))) into mths, pmths from generate_series(1, 12) i;
  cur := private.monthly(hh, f, mths);
  prev := private.monthly(hh, f, pmths);
  r := (make_date(yr, 1, 1), make_date(yr, 12, 31), f.person, f.account, f.category)::private.filt;
  pr := (make_date(yr - 1, 1, 1), make_date(yr - 1, 12, 31), f.person, f.account, f.category)::private.filt;
  cats := private.breakdown(hh, r, 'category');
  pcats := private.breakdown(hh, pr, 'category');
  return jsonb_build_object('year', yr,
    'months', (select jsonb_agg(c.e || jsonb_build_object('prevIncome', prev->(c.ord::int - 1)->'income', 'prevExpense', prev->(c.ord::int - 1)->'expense') order by c.ord)
               from jsonb_array_elements(cur) with ordinality c(e, ord)),
    'totals', private.totals(hh, r), 'prevTotals', private.totals(hh, pr),
    'categories', (select coalesce(jsonb_agg(c || jsonb_build_object(
        'prevIncome', coalesce((select (x->>'income')::bigint from jsonb_array_elements(pcats) x where x->'key' = c->'key'), 0),
        'prevExpense', coalesce((select (x->>'expense')::bigint from jsonb_array_elements(pcats) x where x->'key' = c->'key'), 0))), '[]')
       from jsonb_array_elements(cats) c));
end $$;

create function public.report_breakdown(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); f private.filt := private.filters(p);
  grp text := private.j_enum(p, 'group', array['person','category','account','bank','card','funder'], true);
begin
  return jsonb_build_object('group', grp, 'rows', private.breakdown(hh, f, grp), 'totals', private.totals(hh, f));
end $$;

create function public.report_balances(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); f private.filt := private.filters(p); months text[]; ids bigint[]; mb jsonb;
begin
  months := private.months_between(f.d_from, f.d_to);
  months := months[greatest(1, array_length(months, 1) - 59):];
  ids := private.view_accounts(hh, f);
  mb := private.month_balances(hh, months, ids);
  return jsonb_build_object('months', to_jsonb(months), 'accounts', mb,
    'total', (select jsonb_agg((select coalesce(sum((b->'values'->>(m.ord::int - 1))::bigint), 0) from jsonb_array_elements(mb) b) order by m.ord)
              from unnest(months) with ordinality m(ym, ord)));
end $$;

create function public.report_transfers(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); f private.filt := private.filters(p); items jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'purpose', t.purpose, 'fromAccountId', t.from_account_id, 'toAccountId', t.to_account_id,
      'amount', t.amount, 'date', t.date, 'description', t.description, 'status', t.status, 'responsiblePersonId', t.responsible_person_id,
      'beneficiaryPersonId', t.beneficiary_person_id, 'crossOwner', fa.owner_person_id is distinct from ta.owner_person_id) order by t.date desc, t.id desc), '[]')
    into items
    from transfers t join accounts fa on fa.id = t.from_account_id join accounts ta on ta.id = t.to_account_id
   where t.household_id = hh and t.date between f.d_from and f.d_to
     and (f.account is null or t.from_account_id = f.account or t.to_account_id = f.account)
     and (coalesce(f.person, 0) = 0 or t.responsible_person_id = f.person or t.beneficiary_person_id = f.person);
  return jsonb_build_object('items', items,
    'byPurpose', (select coalesce(jsonb_object_agg(k, v), '{}') from (select e->>'purpose' k, sum((e->>'amount')::bigint) v from jsonb_array_elements(items) e where e->>'status' = 'confirmed' group by 1) s),
    'total', (select coalesce(sum((e->>'amount')::bigint), 0) from jsonb_array_elements(items) e where e->>'status' = 'confirmed'));
end $$;

create function public.report_cards(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); f private.filt := private.filters(p); today date := private.today(); per bigint;
begin
  per := nullif(f.person, 0);
  return jsonb_build_object(
    'spending', private.breakdown(hh, (f.d_from, f.d_to, f.person, null, f.category)::private.filt, 'card'),
    'plans', (select coalesce(jsonb_agg(x order by x->>'purchaseDate' desc), '[]') from (
       select jsonb_build_object('purchaseId', p2.id, 'cardId', p2.card_id, 'description', p2.description, 'totalAmount', p2.total_amount,
          'installmentsCount', p2.installments_count, 'purchaseDate', p2.purchase_date, 'personId', p2.responsible_person_id,
          'remaining', sum(case when inv.due_date >= today then i.amount else 0 end),
          'remainingCount', sum(case when inv.due_date >= today then 1 else 0 end)) x
       from card_purchases p2 join card_installments i on i.purchase_id = p2.id join card_invoices inv on inv.id = i.invoice_id
       where p2.household_id = hh and p2.status = 'confirmed' and p2.installments_count > 1 and (per is null or p2.responsible_person_id = per)
       group by p2.id having sum(case when inv.due_date >= today then i.amount else 0 end) > 0) z),
    'future', (select coalesce(jsonb_agg(jsonb_build_object('month', ym, 'total', total) order by ym), '[]') from (
       select inv.reference_month ym, sum(i.amount) total from card_installments i join card_purchases p2 on p2.id = i.purchase_id
       join card_invoices inv on inv.id = i.invoice_id
       where p2.household_id = hh and p2.status = 'confirmed' and inv.due_date >= date_trunc('month', today) and (per is null or p2.responsible_person_id = per)
       group by 1 order by 1 limit 24) z),
    'byPerson', (select coalesce(jsonb_agg(jsonb_build_object('key', person_id, 'expense', total) order by total desc), '[]') from (
       select fl.person_id, sum(fl.amount) total from private.flows(hh, f.d_from, f.d_to) fl where fl.card_id is not null group by 1) z));
end $$;

-- ---------- "Quem deve a quem?" ----------
/*
 * Funding rules (each money movement counted at most once):
 *  1. expense by P on an account/card OWNED by O (O ≠ P) → P owes O
 *  2. expense-coverage transfer from funder F for beneficiary B into an account NOT owned by F → B owes F.
 *     If the destination is owned by F (Grasielli refilling her own Bradesco used by her mother) the
 *     transfer is informational only — rule 1 already captured the funding.
 *  3. reimbursement transfers (payer → receiver) and 4. manual adjustments settle debts.
 */
create function private.coverage(hh bigint, d_from date, d_to date) returns jsonb
language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'funderPersonId', t.responsible_person_id, 'beneficiaryPersonId', t.beneficiary_person_id,
      'amount', t.amount, 'date', t.date, 'description', t.description, 'fromAccountId', t.from_account_id, 'toAccountId', t.to_account_id,
      'countedAsFunding', t.responsible_person_id is not null and t.beneficiary_person_id is not null
                          and ta.owner_person_id is distinct from t.responsible_person_id and t.responsible_person_id <> t.beneficiary_person_id)
      order by t.date desc), '[]')
    from public.transfers t join public.accounts ta on ta.id = t.to_account_id
   where t.household_id = hh and t.purpose = 'expense_coverage' and t.status = 'confirmed'
     and (d_from is null or t.date >= d_from) and (d_to is null or t.date <= d_to)
$$;

-- every funding (debtor owes creditor) and settling (debtor paid creditor) movement
create function private.settle_moves(hh bigint, d_from date, d_to date, cov jsonb)
returns table (debtor bigint, creditor bigint, funded bigint, settled bigint)
language sql stable as $$
  select fl.person_id, fl.funder_person_id, fl.amount, 0::bigint
    from private.flows(hh, d_from, d_to) fl
   where fl.kind = 'expense' and fl.person_id is not null and fl.funder_person_id is not null and fl.person_id <> fl.funder_person_id
  union all
  select (c->>'beneficiaryPersonId')::bigint, (c->>'funderPersonId')::bigint, (c->>'amount')::bigint, 0
    from jsonb_array_elements(cov) c where (c->>'countedAsFunding')::boolean
  union all
  select t.responsible_person_id, t.beneficiary_person_id, 0, t.amount from public.transfers t
   where t.household_id = hh and t.purpose = 'reimbursement' and t.status = 'confirmed' and t.responsible_person_id <> t.beneficiary_person_id
     and (d_from is null or t.date >= d_from) and (d_to is null or t.date <= d_to)
  union all
  select s.debtor_person_id, s.creditor_person_id, 0, s.amount from public.settlement_adjustments s
   where s.household_id = hh and (d_from is null or s.date >= d_from) and (d_to is null or s.date <= d_to)
$$;

create function public.settlements(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); d_from date := private.j_date(p, 'from'); d_to date := private.j_date(p, 'to'); pairs jsonb; cov jsonb;
begin
  cov := private.coverage(hh, d_from, d_to);
  with pr as (
    select least(debtor, creditor) a, greatest(debtor, creditor) b,
      sum(case when creditor < debtor then funded else 0 end) a_funded_b,   -- creditor = a
      sum(case when creditor > debtor then funded else 0 end) b_funded_a,
      sum(case when debtor < creditor then settled else 0 end) a_settled_to_b, -- debtor = a
      sum(case when debtor > creditor then settled else 0 end) b_settled_to_a
    from private.settle_moves(hh, d_from, d_to, cov) group by 1, 2),
  net as (select *, (a_funded_b - b_settled_to_a) - (b_funded_a - a_settled_to_b) as n from pr)
  select coalesce(jsonb_agg(jsonb_build_object('a', a, 'b', b, 'aFundedB', a_funded_b, 'bFundedA', b_funded_a, 'aSettledToB', a_settled_to_b, 'bSettledToA', b_settled_to_a,
      'settled', least(a_funded_b, b_settled_to_a) + least(b_funded_a, a_settled_to_b),
      'debtor', case when n > 0 then b when n < 0 then a end, 'creditor', case when n > 0 then a when n < 0 then b end, 'outstanding', abs(n)) order by abs(n) desc), '[]')
    into pairs from net;

  return jsonb_build_object(
    'pairs', pairs,
    'people', (select coalesce(jsonb_agg(x), '[]') from (
      select jsonb_build_object('personId', pe.id,
        'spent', coalesce(s.total, 0), 'spentOwnMoney', coalesce(s.own, 0), 'spentOthersMoney', coalesce(s.others, 0), 'spentNoFunder', coalesce(s.nofunder, 0),
        'fundedForOthers', (select coalesce(sum(funded), 0) from private.settle_moves(hh, d_from, d_to, cov) where creditor = pe.id),
        'coverageSent', (select coalesce(sum((c->>'amount')::bigint), 0) from jsonb_array_elements(cov) c where (c->>'funderPersonId')::bigint = pe.id),
        'coverageReceived', (select coalesce(sum((c->>'amount')::bigint), 0) from jsonb_array_elements(cov) c where (c->>'beneficiaryPersonId')::bigint = pe.id),
        'owes', (select coalesce(sum((x->>'outstanding')::bigint), 0) from jsonb_array_elements(pairs) x where (x->>'debtor')::bigint = pe.id),
        'owed', (select coalesce(sum((x->>'outstanding')::bigint), 0) from jsonb_array_elements(pairs) x where (x->>'creditor')::bigint = pe.id),
        'net', (select coalesce(sum(case when (x->>'creditor')::bigint = pe.id then (x->>'outstanding')::bigint when (x->>'debtor')::bigint = pe.id then -(x->>'outstanding')::bigint else 0 end), 0) from jsonb_array_elements(pairs) x)) x
      from people pe
      left join (select fl.person_id, sum(fl.amount) total,
          sum(case when fl.funder_person_id = fl.person_id then fl.amount else 0 end) own,
          sum(case when fl.funder_person_id is not null and fl.funder_person_id <> fl.person_id then fl.amount else 0 end) others,
          sum(case when fl.funder_person_id is null then fl.amount else 0 end) nofunder
        from private.flows(hh, d_from, d_to) fl where fl.kind = 'expense' and fl.person_id is not null group by 1) s on s.person_id = pe.id
      where pe.household_id = hh) z
      where (x->>'spent')::bigint <> 0 or (x->>'fundedForOthers')::bigint <> 0 or (x->>'coverageSent')::bigint <> 0 or (x->>'coverageReceived')::bigint <> 0
         or (x->>'owes')::bigint <> 0 or (x->>'owed')::bigint <> 0),
    'coverage', cov,
    'reimbursements', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'debtor', t.responsible_person_id, 'creditor', t.beneficiary_person_id,
        'amount', t.amount, 'date', t.date, 'description', t.description) order by t.date desc), '[]') from transfers t
        where t.household_id = hh and t.purpose = 'reimbursement' and t.status = 'confirmed'
          and (d_from is null or t.date >= d_from) and (d_to is null or t.date <= d_to)),
    'adjustments', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'debtor', s.debtor_person_id, 'creditor', s.creditor_person_id,
        'amount', s.amount, 'date', s.date, 'notes', s.notes) order by s.date desc), '[]') from settlement_adjustments s
        where s.household_id = hh and (d_from is null or s.date >= d_from) and (d_to is null or s.date <= d_to)),
    'details', (select coalesce(jsonb_agg(jsonb_build_object('source', source, 'id', ref_id, 'date', date, 'description', description, 'amount', amount,
        'personId', person_id, 'funderPersonId', funder_person_id, 'accountId', via_account_id, 'cardId', card_id) order by date desc), '[]') from (
        select * from private.flows(hh, d_from, d_to) fl
        where fl.kind = 'expense' and fl.person_id is not null and fl.funder_person_id is not null and fl.person_id <> fl.funder_person_id
        order by fl.date desc limit 300) d));
end $$;

create function public.create_adjustment(p jsonb) returns bigint
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh(); v_debtor bigint := private.j_id(p, 'debtorPersonId', true); v_creditor bigint := private.j_id(p, 'creditorPersonId', true);
  v_amount bigint := private.j_cents(p, 'amount', true, true); v_date date := private.j_date(p, 'date', true); v_notes text := private.j_text(p, 'notes', false, 500);
  outstanding bigint; v_id bigint;
begin
  if v_debtor = v_creditor then perform private.err('Escolha pessoas diferentes', 'creditorPersonId'); end if;
  perform private.check_person(hh, v_debtor);
  perform private.check_person(hh, v_creditor);
  select (x->>'outstanding')::bigint into outstanding from jsonb_array_elements(public.settlements('{}')->'pairs') x
   where (x->>'debtor')::bigint = v_debtor and (x->>'creditor')::bigint = v_creditor;
  if outstanding is null or v_amount > outstanding then perform private.err('O valor excede o saldo em aberto entre essas pessoas.', 'amount'); end if;
  insert into settlement_adjustments (household_id, debtor_person_id, creditor_person_id, amount, date, notes)
  values (hh, v_debtor, v_creditor, v_amount, v_date, v_notes) returning id into v_id;
  return v_id;
end $$;

create function public.delete_adjustment(p_id bigint) returns void
language plpgsql security definer set search_path = public, private as $$
declare hh bigint := private.require_hh();
begin
  delete from settlement_adjustments where id = p_id and household_id = hh;
  if not found then perform private.err('Acerto não encontrado'); end if;
end $$;

-- ---------------------------------------------------------------------
-- Privileges: only signed-in users may call the API; nothing for anon.
-- ---------------------------------------------------------------------
revoke all on all functions in schema public from public, anon;
revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on all functions in schema private to authenticated;

-- reload the Data API schema cache so the new functions are visible immediately
notify pgrst, 'reload schema';
