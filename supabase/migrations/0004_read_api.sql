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
