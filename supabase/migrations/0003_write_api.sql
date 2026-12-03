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
