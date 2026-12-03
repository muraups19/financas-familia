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
