-- Tarefa 1.36 (correções acumuladas da Onda 1, parte 2), parte de banco.
--
--  a) "Cobrança a definir" (charge_kind 'pending') só em serviço sem venda avulsa
--     (pending_requires_package_only), salvo quando a origem da escrita é a IA ('ai_agent' ou
--     'assistant'): gatilho novo app.appointments_pending_charge. Linha antiga que não mexe na
--     cobrança nem no serviço passa.
--  f) public.save_service ganha p_expected_updated_at: serviço existente só grava com o
--     updated_at visto igual ao atual (service_changed). Cópia da versão de
--     20261208002350_service_price_only.sql:126, com a conferência a mais.
--  g) app.redistribute_sale_pending: o lançamento "ajuste da venda" não leva forma de pagamento
--     que a clínica desligou. Cópia da versão de 20261208001000_service_professionals.sql:843.
--  h) app.seed_org_appointment_status_reasons usa o idioma da clínica ("sem contacto" em pt-PT).
--     Cópia da versão de 20261208001760_security_fixes.sql:1240. Clínicas de Portugal já criadas:
--     o rótulo de fábrica não editado é corrigido.
--  i) public.change_appointment_status_reason: troca só o motivo (e a observação) de Falta ou
--     Desmarcado. O gatilho app.appointments_status_reason (20261208001760:1288) valida o motivo.

-- ---------------------------------------------------------------------------
-- a) "Cobrança a definir" só em serviço sem venda avulsa
-- ---------------------------------------------------------------------------
create or replace function app.appointments_pending_charge()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_origin text;
begin
  if new.charge_kind is distinct from 'pending' then
    return new;
  end if;
  -- Linha que já era "a definir" e não troca de serviço: não confere de novo.
  if tg_op = 'UPDATE' and old.charge_kind = 'pending'
     and old.service_id is not distinct from new.service_id then
    return new;
  end if;
  -- Quem não é da clínica é recusado pelas outras regras, sem saber nada do serviço.
  if auth.uid() is not null and new.organization_id not in (select app.user_org_ids()) then
    return new;
  end if;
  -- A IA nunca grava dinheiro (lei 5): marca sempre "a definir".
  select w.origin into v_origin from app.write_actor() w;
  if v_origin in ('ai_agent', 'assistant') then
    return new;
  end if;
  if exists (select 1 from public.services s
              where s.id = new.service_id and s.organization_id = new.organization_id
                and s.sells_single) then
    raise exception using errcode = '23514', message = 'pending_requires_package_only';
  end if;
  return new;
end;
$$;

revoke all on function app.appointments_pending_charge() from public, anon, authenticated, service_role;

create trigger appointments_charge_pending
  before insert or update on public.appointments
  for each row
  when (new.charge_kind = 'pending')
  execute function app.appointments_pending_charge();

-- ---------------------------------------------------------------------------
-- f) save_service confere o updated_at visto
-- ---------------------------------------------------------------------------
drop function public.save_service(uuid, jsonb, jsonb, jsonb, jsonb, jsonb);

create function public.save_service(
  p_org uuid,
  p_service jsonb,
  p_tiers jsonb default '[]'::jsonb,
  p_terms jsonb default '[]'::jsonb,
  p_packs jsonb default null,
  p_professionals jsonb default null,
  p_expected_updated_at timestamptz default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid := nullif(p_service ->> 'id', '')::uuid;
  v_sells_package boolean := coalesce((p_service ->> 'sells_package')::boolean, false);
  v_sells_plan boolean := coalesce((p_service ->> 'sells_plan')::boolean, false);
  v_terms jsonb := coalesce(nullif(p_terms, 'null'::jsonb), '[]'::jsonb);
  v_packs jsonb := nullif(p_packs, 'null'::jsonb);
  v_profs jsonb := nullif(p_professionals, 'null'::jsonb);
  v_current timestamptz;
begin
  if p_org is null then
    raise exception using errcode = '22023', message = 'organization_required';
  end if;

  if jsonb_array_length(v_terms) > 0 and not v_sells_plan then
    raise exception using errcode = '23514', message = 'terms_require_plan';
  end if;
  if v_sells_plan and not exists (
    select 1 from jsonb_to_recordset(v_terms) as t (months smallint) where t.months = 1
  ) then
    raise exception using errcode = '23514', message = 'plan_requires_monthly_term';
  end if;
  if v_packs is not null then
    if jsonb_typeof(v_packs) <> 'array' then
      raise exception using errcode = '22023', message = 'invalid_packs';
    end if;
    if jsonb_array_length(v_packs) > 10 then
      raise exception using errcode = '23514', message = 'too_many_packs';
    end if;
    if (select count(distinct p.sessions) <> count(*)
             from jsonb_to_recordset(v_packs) as p (sessions integer)) then
      raise exception using errcode = '22023', message = 'invalid_packs';
    end if;
    if jsonb_array_length(v_packs) > 0 and not v_sells_package then
      raise exception using errcode = '23514', message = 'pack_requires_package';
    end if;
    if v_sells_package and not exists (
      select 1 from jsonb_to_recordset(v_packs) as n (sessions integer, active boolean)
       where coalesce(n.active, true)) then
      raise exception using errcode = '23514', message = 'package_needs_pack';
    end if;
  end if;
  if v_profs is not null then
    if jsonb_typeof(v_profs) <> 'array' or jsonb_array_length(v_profs) > 200
       or exists (select 1 from jsonb_array_elements(v_profs) as e (v)
                   where jsonb_typeof(e.v) <> 'object' or nullif(e.v ->> 'user_id', '') is null)
       or (select count(distinct x.user_id) <> count(*)
             from jsonb_to_recordset(v_profs) as x (user_id uuid)) then
      raise exception using errcode = '22023', message = 'invalid_professionals';
    end if;
  end if;

  if v_id is null then
    insert into public.services (
      organization_id, name, duration_min, description, is_group_class,
      sells_single, sells_package, sells_plan, single_price_cents, package_discount_enabled,
      plan_sessions_per_week, vat_mode, vat_rate_bp, vat_exemption_reason, status
    ) values (
      p_org,
      p_service ->> 'name',
      (p_service ->> 'duration_min')::integer,
      nullif(p_service ->> 'description', ''),
      coalesce((p_service ->> 'is_group_class')::boolean, false),
      coalesce((p_service ->> 'sells_single')::boolean, false),
      v_sells_package,
      v_sells_plan,
      (p_service ->> 'single_price_cents')::bigint,
      false,
      (p_service ->> 'plan_sessions_per_week')::smallint,
      nullif(p_service ->> 'vat_mode', ''),
      (p_service ->> 'vat_rate_bp')::integer,
      nullif(p_service ->> 'vat_exemption_reason', ''),
      coalesce(p_service ->> 'status', 'active')
    )
    returning id into v_id;
  else
    -- Trava a linha e confere a versão vista: quem guardou por cima de outra pessoa recebe
    -- service_changed e nada é gravado. A RLS que não deixa ver/alterar a linha cai em
    -- service_not_found, sem dizer se ela existe.
    select s.updated_at into v_current
      from public.services s
     where s.id = v_id and s.organization_id = p_org
       for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'service_not_found';
    end if;
    if p_expected_updated_at is null or p_expected_updated_at <> v_current then
      raise exception using errcode = '22023', message = 'service_changed';
    end if;

    update public.services s set
      name = p_service ->> 'name',
      duration_min = (p_service ->> 'duration_min')::integer,
      description = nullif(p_service ->> 'description', ''),
      is_group_class = coalesce((p_service ->> 'is_group_class')::boolean, false),
      sells_single = coalesce((p_service ->> 'sells_single')::boolean, false),
      sells_package = v_sells_package,
      sells_plan = v_sells_plan,
      single_price_cents = (p_service ->> 'single_price_cents')::bigint,
      package_discount_enabled = false,
      plan_sessions_per_week = (p_service ->> 'plan_sessions_per_week')::smallint,
      vat_mode = nullif(p_service ->> 'vat_mode', ''),
      vat_rate_bp = (p_service ->> 'vat_rate_bp')::integer,
      vat_exemption_reason = nullif(p_service ->> 'vat_exemption_reason', ''),
      status = coalesce(p_service ->> 'status', s.status)
    where s.id = v_id and s.organization_id = p_org;
    -- A RLS que não acha a linha (outra clínica, sem permissão) também cai aqui.
    if not found then
      raise exception using errcode = 'P0002', message = 'service_not_found';
    end if;
  end if;

  delete from public.service_plan_terms where service_id = v_id and organization_id = p_org;
  insert into public.service_plan_terms (organization_id, service_id, months, monthly_price_cents)
  select p_org, v_id, t.months, t.monthly_price_cents
    from jsonb_to_recordset(v_terms) as t (months smallint, monthly_price_cents bigint);

  if v_packs is not null then
    -- Primeiro desliga o que saiu da lista (ou foi desligado), depois grava os que valem: o teto
    -- de 10 ativos conta já sem os que saíram.
    update public.service_packs p
       set active = false
     where p.service_id = v_id and p.organization_id = p_org and p.active
       and not exists (
         select 1 from jsonb_to_recordset(v_packs) as n (sessions integer, active boolean)
          where n.sessions = p.sessions and coalesce(n.active, true));
    insert into public.service_packs (organization_id, service_id, sessions, total_cents, active, sort)
    select p_org, v_id, n.sessions, n.total_cents, coalesce(n.active, true), coalesce(n.sort, 0)
      from jsonb_to_recordset(v_packs) as n (sessions integer, total_cents bigint, active boolean, sort integer)
     order by coalesce(n.sort, 0)
    on conflict (service_id, sessions) do update
      set total_cents = excluded.total_cents, active = excluded.active, sort = excluded.sort;
  end if;

  if v_profs is not null then
    delete from public.service_professionals sp
     where sp.service_id = v_id and sp.organization_id = p_org
       and sp.user_id not in (select x.user_id from jsonb_to_recordset(v_profs) as x (user_id uuid));
    -- Guardar também apaga qualquer sobra de preço por profissional (só vale o do serviço).
    insert into public.service_professionals (organization_id, service_id, user_id)
    select p_org, v_id, x.user_id
      from jsonb_to_recordset(v_profs) as x (user_id uuid)
    on conflict (service_id, user_id) do update set single_price_cents = null
      where public.service_professionals.single_price_cents is not null;
  end if;

  return v_id;
end;
$$;

revoke all on function public.save_service(uuid, jsonb, jsonb, jsonb, jsonb, jsonb, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.save_service(uuid, jsonb, jsonb, jsonb, jsonb, jsonb, timestamptz)
  to authenticated;

-- ---------------------------------------------------------------------------
-- g) "Ajuste da venda" sem forma de pagamento desligada pela clínica
-- ---------------------------------------------------------------------------
create or replace function app.redistribute_sale_pending(p_org uuid, p_sale_id uuid, p_new_total bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.sales;
  v_received bigint;
  v_pending bigint;
  v_count integer;
  v_diff bigint;
  v_each bigint;
  v_category uuid;
  v_name text;
begin
  select s.* into v_sale from public.sales s where s.id = p_sale_id and s.organization_id = p_org;
  if not found then
    raise exception using errcode = '22023', message = 'sale_not_found';
  end if;

  select coalesce(sum(e.amount_cents) filter (where e.status = 'paid'), 0),
         coalesce(sum(e.amount_cents) filter (where e.status = 'pending'), 0),
         (count(*) filter (where e.status = 'pending'))::integer
    into v_received, v_pending, v_count
    from public.finance_entries e
   where e.organization_id = p_org and e.sale_id = p_sale_id and e.appointment_id is null;
  if p_new_total < v_received then
    raise exception using errcode = '23514', message = 'total_below_received';
  end if;
  v_diff := p_new_total - v_received - v_pending;
  if v_diff = 0 then
    return;
  end if;

  if v_count = 0 then
    select c.id into v_category
      from public.finance_categories c
     where c.organization_id = p_org and c.kind = 'income' and c.default_key = 'sales';
    if v_category is null then
      raise exception using errcode = '22023', message = 'sales_category_missing';
    end if;
    select s.name into v_name
      from public.services s where s.id = v_sale.service_id and s.organization_id = p_org;
    -- Forma da venda só se a clínica ainda a aceita (sem linha em org_payment_methods = aceita).
    insert into public.finance_entries (
      organization_id, kind, description, amount_cents, due_date, category_id, planned_method,
      patient_id, sale_id)
    select p_org, 'income',
           left(coalesce(v_name, ''), 100) || ' · ajuste da venda',
           v_diff, (now() at time zone o.timezone)::date, v_category,
           case when app.is_org_payment_method(p_org, v_sale.payment_method)
                     and not exists (select 1 from public.org_payment_methods m
                                      where m.organization_id = p_org
                                        and m.method_key = v_sale.payment_method
                                        and not m.accepted)
                then v_sale.payment_method end,
           v_sale.patient_id, p_sale_id
      from public.organizations o where o.id = p_org;
    return;
  end if;

  if p_new_total = v_received then
    delete from public.finance_entries e
     where e.organization_id = p_org and e.sale_id = p_sale_id
       and e.appointment_id is null and e.status = 'pending';
    return;
  end if;

  v_each := trunc(v_diff::numeric / v_count)::bigint;
  if exists (
    select 1
      from (select e.amount_cents,
                   row_number() over (order by e.due_date, e.id) as n
              from public.finance_entries e
             where e.organization_id = p_org and e.sale_id = p_sale_id
               and e.appointment_id is null and e.status = 'pending') x
     where x.amount_cents + v_each + case when x.n = v_count then v_diff - v_each * v_count else 0 end <= 0) then
    raise exception using errcode = '23514', message = 'pending_too_small';
  end if;

  update public.finance_entries e
     set amount_cents = e.amount_cents + v_each
                        + case when x.n = v_count then v_diff - v_each * v_count else 0 end
    from (select e2.id, row_number() over (order by e2.due_date, e2.id) as n
            from public.finance_entries e2
           where e2.organization_id = p_org and e2.sale_id = p_sale_id
             and e2.appointment_id is null and e2.status = 'pending') x
   where e.id = x.id and e.organization_id = p_org;
end;
$$;

revoke all on function app.redistribute_sale_pending(uuid, uuid, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- h) Motivos de fábrica no idioma da clínica
-- ---------------------------------------------------------------------------
create or replace function app.seed_org_appointment_status_reasons(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_label text := 'Venda cancelada';
  v_n integer := 0;
  v_no_contact text;
begin
  if not exists (select 1 from public.appointment_status_reasons r where r.organization_id = p_org) then
    select case when o.locale = 'pt-PT' then 'Não avisou / sem contacto'
                else 'Não avisou / sem contato' end
      into v_no_contact
      from public.organizations o where o.id = p_org;
    insert into public.appointment_status_reasons
      (organization_id, sort, label, applies_no_show, applies_cancelled, system_key)
    values
      (p_org, 1, 'Esqueceu', true, false, null),
      (p_org, 2, coalesce(v_no_contact, 'Não avisou / sem contato'), true, false, null),
      (p_org, 3, 'Imprevisto pessoal ou familiar', true, true, null),
      (p_org, 4, 'Problema de saúde', true, true, null),
      (p_org, 5, 'Trabalho ou compromisso', true, true, null),
      (p_org, 6, 'Trânsito, transporte ou clima', true, true, null),
      (p_org, 7, 'Desistiu do tratamento', true, true, null),
      (p_org, 8, 'Outro', true, true, null),
      (p_org, 1000, 'Paciente excluído', false, true, 'patient_archived');
  end if;

  if exists (select 1 from public.appointment_status_reasons r
              where r.organization_id = p_org and r.system_key = 'sale_cancelled') then
    return;
  end if;
  -- Nome já usado por motivo ativo da clínica: "(sistema)", e depois "(sistema 2)", "(sistema 3)"...
  while exists (select 1 from public.appointment_status_reasons r
                 where r.organization_id = p_org and r.active and lower(r.label) = lower(v_label)) loop
    v_n := v_n + 1;
    v_label := 'Venda cancelada (sistema' || case when v_n > 1 then ' ' || v_n else '' end || ')';
  end loop;
  insert into public.appointment_status_reasons
    (organization_id, sort, label, applies_no_show, applies_cancelled, system_key)
  values (p_org, 1001, v_label, false, true, 'sale_cancelled');
end;
$$;

revoke all on function app.seed_org_appointment_status_reasons(uuid)
  from public, anon, authenticated, service_role;

-- Clínicas de Portugal já criadas: só o rótulo de fábrica igual ao original muda (o editado pela
-- clínica fica). Se a clínica já tem um motivo ativo "sem contacto", não troca (nome repetido).
update public.appointment_status_reasons r
   set label = 'Não avisou / sem contacto'
  from public.organizations o
 where o.id = r.organization_id
   and o.locale = 'pt-PT'
   and r.system_key is null
   and r.label = 'Não avisou / sem contato'
   and not exists (select 1 from public.appointment_status_reasons x
                    where x.organization_id = r.organization_id and x.active
                      and lower(x.label) = lower('Não avisou / sem contacto'));

-- ---------------------------------------------------------------------------
-- i) Trocar o motivo de Falta ou Desmarcado
-- ---------------------------------------------------------------------------
-- Mesma regra de escopo das outras edições de atendimento: agenda.edit "equipe" em qualquer um,
-- "só os meus" só no próprio. Atendimento de outra clínica: not_found. Grava só o motivo e a
-- observação (status_reason); o gatilho app.appointments_status_reason valida o motivo e o
-- gatilho de auditoria registra a troca.
create or replace function public.change_appointment_status_reason(
  p_org uuid, p_appointment uuid, p_reason uuid, p_note text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scope text;
  v_appt public.appointments;
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'agenda.edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  v_scope := app.permission_scope(p_org, 'agenda.edit');

  select a.* into v_appt
    from public.appointments a
   where a.id = p_appointment and a.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'not_found';
  end if;
  if not coalesce(v_scope = 'team'
                  or (v_scope = 'own' and v_appt.professional_user_id = auth.uid()), false) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if v_appt.status not in ('no_show', 'cancelled') then
    raise exception using errcode = '22023', message = 'invalid_status';
  end if;

  update public.appointments a
     set status_reason_id = p_reason,
         status_reason = p_note
   where a.id = p_appointment and a.organization_id = p_org;
end;
$$;

revoke all on function public.change_appointment_status_reason(uuid, uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.change_appointment_status_reason(uuid, uuid, uuid, text)
  to authenticated;
