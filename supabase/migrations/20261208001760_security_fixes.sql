-- Correções da auditoria de segurança de 07/12, PR 2: banco e permissões (tarefa 1.32).
-- Número acima da última migration da main (regra de 07/12); o plano reservava 001600.
--
--  C. public.log_event deixa de ser chamável pela API (nenhuma tela a usa; só funções do banco
--     security definer, que continuam podendo). Paciente informado tem de ser da clínica.
--  D. public.team_check_invite devolve só 'ok' (ou os erros de antes): a API não revela mais se
--     o e-mail tem conta. Quem tem conta é descoberto por public.team_invite_kind, só
--     service_role, chamada pelo servidor; public.team_invite_target deixa de devolver o tipo.
--  I. Preço do atendimento avulso vem da tabela (serviço, ou do profissional, 1.10d). Diferente
--     só com a permissão nova agenda.price_override e justificativa (price_note); o gatilho grava
--     quem mudou e quando (price_changed_by/at). Atendimento que não muda preço, serviço,
--     profissional nem cobrança não é tocado. A IA nunca tem a permissão (lei 5).
--  J1. "1ª parcela já paga" na venda só com a permissão nova sales.first_paid (só o
--     Administrador, perfil protegido, tem de saída).
--  J2. Sem "Ver equipe": cada um lê só o próprio vínculo; org_directory e member_names devolvem
--     nome, cor e tipo dos colegas, sem cargo, convite pendente nem parte do e-mail.
--  J3. sale_summary: nome do paciente só no alcance de quem pede; total só com permissão de
--     valores. Histórico de ajustes da venda pela função public.sale_adjustment_list (valores só
--     com sales.finance_view); a tabela deixa de ser lida direto pela sessão.

-- ---------------------------------------------------------------------------
-- C. log_event
-- ---------------------------------------------------------------------------
create or replace function public.log_event(
  p_org uuid,
  p_action text,
  p_entity text,
  p_entity_id text,
  p_patient_id uuid,
  p_metadata jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_action is null or p_action not in ('read', 'export', 'print') then
    raise exception using errcode = '22023', message = 'invalid_action';
  end if;
  if auth.uid() is null or p_org is null or p_org not in (select app.user_org_ids()) then
    raise exception using errcode = '42501', message = 'not_member';
  end if;
  if p_entity is null or length(p_entity) = 0 or length(p_entity) > 100
     or length(coalesce(p_entity_id, '')) > 200
     or pg_column_size(coalesce(p_metadata, '{}')) > 8192 then
    raise exception using errcode = '22023', message = 'invalid_event';
  end if;
  -- O paciente do registro é da clínica do registro (nunca de outra).
  if p_patient_id is not null and not exists (
    select 1 from public.patients p where p.id = p_patient_id and p.organization_id = p_org
  ) then
    raise exception using errcode = '22023', message = 'invalid_event';
  end if;
  perform app.log_event(p_org, p_action, p_entity, p_entity_id, p_patient_id, p_metadata, auth.uid());
end;
$$;

-- Só as funções do banco (dono) chamam; a sessão do app não.
revoke all on function public.log_event(uuid, text, text, text, uuid, jsonb)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- D. Convite
-- ---------------------------------------------------------------------------
create or replace function public.team_check_invite(p_org uuid, p_email text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_user uuid;
  v_used integer;
  v_max integer;
begin
  perform app.team_require_admin(p_org);
  if not app.is_valid_email(v_email) then
    raise exception using errcode = '22023', message = 'invalid_email';
  end if;
  -- Antes de olhar auth.users: 3 consultas por e-mail e 30 por clínica, por hora.
  if not app.team_rate_ok(v_email, 'team_check', 3)
     or not app.team_rate_ok(p_org::text, 'team_check_org', 30) then
    raise exception using errcode = 'P0L22', message = 'rate_limited';
  end if;

  select u.id into v_user
    from auth.users u
   where lower(u.email) = v_email and u.deleted_at is null
   order by u.created_at limit 1;

  if v_user is not null and exists (
    select 1 from public.memberships m where m.organization_id = p_org and m.user_id = v_user
  ) then
    raise exception using errcode = '23505', message = 'already_member';
  end if;

  select o.max_users into v_max from public.organizations o where o.id = p_org;
  select count(*)::integer into v_used from public.memberships m
   where m.organization_id = p_org and m.status in ('active', 'invited');
  if v_used >= v_max then
    raise exception using errcode = 'P0L20', message = 'user_limit_reached';
  end if;

  -- Não diz se o e-mail tem conta (1.32-D): o servidor descobre por team_invite_kind.
  return 'ok';
end;
$$;

-- Que link mandar: conta confirmada recebe entrada (existing_user); sem conta, ou conta que nunca
-- aceitou, recebe convite (new_user). Só o servidor (service_role) chama, depois de
-- team_check_invite já ter conferido o administrador.
create or replace function public.team_invite_kind(p_org uuid, p_email text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_confirmed timestamptz;
  v_found boolean;
begin
  if p_org is null or not app.is_valid_email(v_email) then
    raise exception using errcode = '22023', message = 'invalid_email';
  end if;
  select true, u.email_confirmed_at into v_found, v_confirmed
    from auth.users u
   where lower(u.email) = v_email and u.deleted_at is null
   order by u.created_at limit 1;
  return case when v_found and v_confirmed is not null then 'existing_user' else 'new_user' end;
end;
$$;

revoke all on function public.team_invite_kind(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.team_invite_kind(uuid, text) to service_role;

-- Muda o tipo devolvido (sem o tipo de conta): apagada e recriada.
drop function public.team_invite_target(uuid, uuid);

create function public.team_invite_target(p_org uuid, p_membership_id uuid)
returns table (user_id uuid, email text, message text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.team_require_admin(p_org);
  return query
    select m.user_id, u.email::text, m.invite_message
      from public.memberships m
      join auth.users u on u.id = m.user_id
     where m.id = p_membership_id and m.organization_id = p_org and m.status = 'invited';
  if not found then
    raise exception using errcode = '22023', message = 'not_invited';
  end if;
end;
$$;

revoke all on function public.team_invite_target(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.team_invite_target(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Permissões novas
-- ---------------------------------------------------------------------------
insert into public.permission_catalog (key, area, label_key, depends_on, restricted, has_scope, levels, sort) values
  ('agenda.price_override', 'agenda', 'permissions.agenda.price_override', '{agenda.view}', false, false, null, 97),
  ('sales.first_paid', 'sales', 'permissions.sales.first_paid', '{sales.create}', false, false, null, 98);

-- ---------------------------------------------------------------------------
-- I. Preço do atendimento avulso
-- ---------------------------------------------------------------------------
alter table public.appointments
  add column price_note text
    constraint appointments_price_note_len check (price_note is null or char_length(price_note) between 1 and 200),
  add column price_changed_by uuid,
  add column price_changed_at timestamptz;

comment on column public.appointments.price_note is
  'Justificativa de preço avulso diferente do de tabela (1.32-I). Vazio = preço de tabela.';

-- Preço de tabela do avulso: o do profissional no serviço (1.10d) ou o do serviço.
create or replace function app.table_single_price(p_org uuid, p_service_id uuid, p_user_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select sp.single_price_cents from public.service_professionals sp
      where sp.organization_id = p_org and sp.service_id = p_service_id and sp.user_id = p_user_id),
    (select s.single_price_cents from public.services s
      where s.organization_id = p_org and s.id = p_service_id))
$$;

revoke all on function app.table_single_price(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function app.table_single_price(uuid, uuid, uuid) to authenticated;

create or replace function app.appointments_price_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_table bigint;
begin
  -- Quem mudou é sempre o banco que diz.
  if tg_op = 'UPDATE' then
    if (new.price_cents, new.service_id, new.professional_user_id, new.charge_kind, new.price_note)
       is not distinct from
       (old.price_cents, old.service_id, old.professional_user_id, old.charge_kind, old.price_note) then
      new.price_changed_by := old.price_changed_by;
      new.price_changed_at := old.price_changed_at;
      return new;
    end if;
  end if;
  if new.charge_kind is distinct from 'single' then
    new.price_note := null;
    new.price_changed_by := null;
    new.price_changed_at := null;
    return new;
  end if;
  if app.is_trusted_db_role() then
    return new;
  end if;
  -- Serviço de outra clínica: a chave estrangeira composta recusa com o erro certo.
  if not exists (select 1 from public.services s
                  where s.id = new.service_id and s.organization_id = new.organization_id) then
    return new;
  end if;

  v_table := app.table_single_price(new.organization_id, new.service_id, new.professional_user_id);
  if new.price_cents is not distinct from v_table then
    new.price_note := null;
    new.price_changed_by := null;
    new.price_changed_at := null;
    return new;
  end if;
  if not app.has_permission(new.organization_id, 'agenda.price_override') then
    raise exception using errcode = '42501', message = 'price_not_allowed';
  end if;
  new.price_note := nullif(btrim(coalesce(new.price_note, '')), '');
  if new.price_note is null then
    raise exception using errcode = '22023', message = 'price_note_required';
  end if;
  new.price_changed_by := auth.uid();
  new.price_changed_at := now();
  return new;
end;
$$;

revoke all on function app.appointments_price_guard() from public, anon, authenticated, service_role;

create trigger appointments_price_guard
  before insert or update on public.appointments
  for each row execute function app.appointments_price_guard();

-- Agendar grava também a justificativa do preço (a mesma da 1.27, com price_note).
create or replace function public.create_appointment(p_org uuid, p_appointment jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_request uuid;
  v_id uuid;
begin
  if p_org is null or p_appointment is null or jsonb_typeof(p_appointment) <> 'object' then
    raise exception using errcode = '22023', message = 'invalid_appointment';
  end if;
  v_request := nullif(p_appointment ->> 'client_request_id', '')::uuid;
  if v_request is null then
    raise exception using errcode = '22023', message = 'invalid_appointment';
  end if;

  -- Um envio por vez de cada pedido: quem esperou já enxerga o que o outro gravou.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'appointment_request:' || p_org::text || ':' || v_request::text, 0));
  select a.id into v_id
    from public.appointments a
   where a.organization_id = p_org and a.client_request_id = v_request;
  if found then
    return v_id;
  end if;

  v_id := gen_random_uuid();
  insert into public.appointments (
    id, organization_id, client_request_id, patient_id, service_id, room_id,
    professional_user_id, starts_at, duration_min, status, charge_kind, price_cents, sale_id,
    sales_owner_user_id, notes, status_reason_id, status_reason, price_note)
  select v_id, p_org, v_request, a.patient_id, a.service_id, a.room_id, a.professional_user_id,
         a.starts_at, a.duration_min, coalesce(a.status, 'scheduled'), a.charge_kind,
         a.price_cents, a.sale_id, a.sales_owner_user_id, a.notes, a.status_reason_id,
         left(a.status_reason, 200), a.price_note
    from jsonb_to_record(p_appointment) as a (
      patient_id uuid, service_id uuid, room_id uuid, professional_user_id uuid,
      starts_at timestamptz, duration_min integer, status text, charge_kind text,
      price_cents bigint, sale_id uuid, sales_owner_user_id uuid, notes text,
      status_reason_id uuid, status_reason text, price_note text);
  return v_id;
end;
$$;

revoke all on function public.create_appointment(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.create_appointment(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- J1. 1ª parcela paga (a mesma da 1.19, com a permissão nova)
-- ---------------------------------------------------------------------------
create or replace function app.create_sale_entries(
  p_org uuid, p_sale_id uuid, p_installments jsonb, p_first_paid boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.sales;
  v_name text;
  v_category uuid;
  v_count integer;
  v_sum bigint;
  v_all_positive boolean;
begin
  if not app.is_trusted_db_role()
     and (p_org is null or (p_org in (select app.user_org_ids())) is not true
          or not app.has_permission(p_org, 'sales.create')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  -- 1ª parcela já paga só com a permissão própria (1.32-J1).
  if p_first_paid and not app.is_trusted_db_role()
     and not app.has_permission(p_org, 'sales.first_paid') then
    raise exception using errcode = '42501', message = 'forbidden_first_paid';
  end if;

  select s.* into v_sale
    from public.sales s
   where s.id = p_sale_id and s.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = '22023', message = 'sale_not_found';
  end if;
  if not app.is_trusted_db_role() and v_sale.created_by is distinct from auth.uid() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if v_sale.cancelled_at is not null or v_sale.payment_mode = 'per_session'
     or exists (select 1 from public.finance_entries e
                 where e.organization_id = p_org and e.sale_id = p_sale_id) then
    raise exception using errcode = '22023', message = 'sale_entries_not_allowed';
  end if;

  if p_installments is null or jsonb_typeof(p_installments) <> 'array' then
    raise exception using errcode = '22023', message = 'installments_mismatch';
  end if;
  v_count := jsonb_array_length(p_installments);
  select coalesce(sum(i.amount_cents), 0), coalesce(bool_and(i.amount_cents > 0), false)
    into v_sum, v_all_positive
    from jsonb_to_recordset(p_installments) as i (amount_cents bigint);
  if v_count not between 1 and 60
     or (v_sale.payment_mode = 'upfront' and v_count <> 1)
     or not v_all_positive
     or v_sum <> v_sale.total_cents then
    raise exception using errcode = '22023', message = 'installments_mismatch';
  end if;

  select c.id into v_category
    from public.finance_categories c
   where c.organization_id = p_org and c.kind = 'income' and c.default_key = 'sales';
  if v_category is null then
    raise exception using errcode = '22023', message = 'sales_category_missing';
  end if;
  select s.name into v_name
    from public.services s
   where s.id = v_sale.service_id and s.organization_id = p_org;

  insert into public.finance_entries (
    organization_id, kind, description, amount_cents, due_date, category_id, planned_method,
    status, paid_at, paid_method, patient_id, sale_id, installment_number, installment_count,
    recurrence_group_id, recurrence_kind, client_request_id, request_seq)
  select p_org, 'income',
         case when v_count > 1 then v_name || ' · parcela ' || item.n || '/' || v_count else v_name end,
         i.amount_cents, i.due_date, v_category, v_sale.payment_method,
         case when p_first_paid and item.n = 1 then 'paid' else 'pending' end,
         case when p_first_paid and item.n = 1 then now() end,
         case when p_first_paid and item.n = 1 then v_sale.payment_method end,
         v_sale.patient_id, p_sale_id,
         case when v_count > 1 then item.n::smallint end,
         case when v_count > 1 then v_count::smallint end,
         case when v_count > 1 then p_sale_id end,
         case when v_count > 1 then 'installments' else 'single' end,
         v_sale.client_request_id, item.n::smallint
    from jsonb_array_elements(p_installments) with ordinality as item (value, n)
   cross join lateral jsonb_to_record(item.value) as i (amount_cents bigint, due_date date)
   order by item.n;
end;
$$;

revoke all on function app.create_sale_entries(uuid, uuid, jsonb, boolean)
  from public, anon, authenticated, service_role;
grant execute on function app.create_sale_entries(uuid, uuid, jsonb, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- J2. Equipe
-- ---------------------------------------------------------------------------
drop policy memberships_select_same_org on public.memberships;
create policy memberships_select_same_org
  on public.memberships
  for select
  to authenticated
  using (user_id = (select auth.uid()) and organization_id in (select app.user_org_ids())
         or organization_id in (select app.orgs_with_permission('clinic_settings.team_view')));

create or replace function public.org_directory(p_org uuid)
returns table (
  user_id uuid, display_name text, job_title text, collaborator_type text,
  agenda_color text, status text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_team boolean;
begin
  if auth.uid() is null or p_org is null or p_org not in (select app.user_org_ids()) then
    raise exception using errcode = '42501', message = 'not_member';
  end if;
  -- Sem "Ver equipe": nome, cor e tipo dos colegas (a agenda, o financeiro e as vendas precisam);
  -- sem cargo, sem convite pendente e sem parte do e-mail (1.32-J2).
  v_team := app.has_permission(p_org, 'clinic_settings.team_view');
  return query
    select m.user_id,
           case when m.status = 'invited' then split_part(u.email::text, '@', 1)
                else coalesce(
                  nullif(btrim(p.preferred_name), ''),
                  nullif(btrim(p.full_name), ''),
                  nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
                  nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
                  case when v_team or m.user_id = auth.uid()
                       then split_part(u.email::text, '@', 1) end)
           end,
           case when v_team or m.user_id = auth.uid() then m.job_title end,
           m.collaborator_type, m.agenda_color, m.status
      from public.memberships m
      join auth.users u on u.id = m.user_id
      left join public.user_profiles p on p.user_id = m.user_id
     where m.organization_id = p_org
       and (v_team or m.status <> 'invited')
     order by m.created_at, m.id;
end;
$$;

create or replace function public.member_names(p_org uuid, p_user_ids uuid[])
returns table (user_id uuid, name text, active boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id,
         case when m.status = 'invited'
                then case when app.has_permission(p_org, 'clinic_settings.team_view')
                          then split_part(u.email::text, '@', 1) end
              else coalesce(
                nullif(btrim(p.preferred_name), ''),
                nullif(btrim(p.full_name), ''),
                nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
                nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
                case when app.has_permission(p_org, 'clinic_settings.team_view')
                       or m.user_id = auth.uid()
                     then split_part(u.email::text, '@', 1) end)
         end,
         m.status = 'active'
    from public.memberships m
    join auth.users u on u.id = m.user_id
    left join public.user_profiles p on p.user_id = m.user_id
   where m.organization_id = p_org
     and p_org in (select app.user_org_ids())
     and m.user_id = any (p_user_ids)
$$;

-- ---------------------------------------------------------------------------
-- J3. Nome do paciente e valores da venda
-- ---------------------------------------------------------------------------
create or replace function public.sale_summary(p_org uuid, p_sale_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_money boolean;
  v_total boolean;
  v_scope text;
  v_today date;
  v_sale jsonb;
  v_balance jsonb;
  v_installments jsonb;
begin
  if p_org is null or p_sale_id is null
     or (p_org in (select app.user_org_ids())) is not true
     or not (app.has_permission(p_org, 'sales.view')
             or app.has_permission(p_org, 'patients.packages_view')) then
    return null;
  end if;

  v_money := app.has_permission(p_org, 'finance.view');
  v_total := v_money or app.has_permission(p_org, 'sales.finance_view')
             or app.has_permission(p_org, 'patients.finance_view');
  v_scope := case when app.has_permission(p_org, 'patients.view')
                  then app.permission_scope(p_org, 'patients.view') end;

  select jsonb_build_object(
           'sale_id', s.id,
           'patient_id', s.patient_id,
           -- Nome só no alcance de quem pede (1.32-J3).
           'patient_name', case
             when v_scope is not null
              and (v_scope <> 'own' or p.created_by = (select auth.uid())
                   or app.is_my_patient(p_org, p.id))
             then p.full_name end,
           'service_id', s.service_id,
           'service_name', sv.name,
           'kind', s.kind,
           'quantity', s.quantity,
           'total_cents', case when v_total then s.total_cents end,
           'payment_mode', s.payment_mode,
           'sold_on', s.sold_on,
           'cancelled_at', s.cancelled_at)
    into v_sale
    from public.sales s
    join public.patients p on p.id = s.patient_id and p.organization_id = s.organization_id
    join public.services sv on sv.id = s.service_id and sv.organization_id = s.organization_id
   where s.id = p_sale_id and s.organization_id = p_org;
  if not found then
    return null;
  end if;

  select (now() at time zone o.timezone)::date into v_today
    from public.organizations o where o.id = p_org;

  select jsonb_build_object(
           'quantity', b.quantity, 'consumed', b.consumed, 'scheduled', b.scheduled,
           'remaining', b.remaining, 'unscheduled', b.unscheduled)
    into v_balance
    from public.sale_balances(p_org, array[p_sale_id]) b;

  select coalesce(jsonb_agg(
           jsonb_build_object(
             'n', coalesce(e.installment_number, 1),
             'count', coalesce(e.installment_count, 1),
             'state', case
               when e.status = 'paid' then 'paid'
               when e.due_date < v_today then 'overdue'
               else 'upcoming'
             end)
           || case when v_money
                then jsonb_build_object('amount_cents', e.amount_cents, 'due_date', e.due_date)
                else '{}'::jsonb end
           order by coalesce(e.installment_number, 1), e.due_date, e.id), '[]'::jsonb)
    into v_installments
    from public.finance_entries e
   where e.organization_id = p_org and e.sale_id = p_sale_id;

  return v_sale || jsonb_build_object('balance', v_balance, 'installments', v_installments);
end;
$$;

-- Histórico de ajustes da venda (1.10d/1.29): valores antes e depois só com sales.finance_view.
create or replace function public.sale_adjustment_list(p_org uuid, p_sale_id uuid)
returns table (
  id uuid, created_at timestamptz, kind text, actor_user_id uuid, before jsonb, after jsonb,
  reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_money boolean;
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  v_money := app.has_permission(p_org, 'sales.finance_view');
  return query
    select a.id, a.created_at, a.kind, a.actor_user_id,
           case when v_money then a.before else a.before - 'total_cents' - 'unit_price_cents' end,
           case when v_money then a.after else a.after - 'total_cents' - 'unit_price_cents' end,
           a.reason
      from public.sale_adjustments a
     where a.organization_id = p_org and a.sale_id = p_sale_id
     order by a.created_at, a.id;
end;
$$;

revoke all on function public.sale_adjustment_list(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.sale_adjustment_list(uuid, uuid) to authenticated;

-- A sessão não lê mais a tabela direto (os valores saíam pela API a quem só vê a venda).
revoke select on table public.sale_adjustments from authenticated;

-- ---------------------------------------------------------------------------
-- J3 (auditoria do PR 2): valores da venda fora da API, nome e id do paciente no alcance,
-- e app.table_single_price só pelo gatilho.
-- O /rest/v1 é público: tudo o que authenticated pode ler numa tabela sai pela API para quem a
-- política de linha deixa. Os valores da venda passam a sair só por funções com a regra.
-- ---------------------------------------------------------------------------

-- Paciente no alcance de "Ver pacientes" de quem pede (a mesma regra do sale_summary):
-- equipe vê todos; "só os meus" vê os que criou ou atende; sem a permissão, nenhum.
create or replace function app.patient_in_scope(p_org uuid, p_patient_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_scope text;
begin
  if p_org is null or p_patient_id is null then
    return false;
  end if;
  v_scope := app.permission_scope(p_org, 'patients.view');
  return case v_scope
           when 'team' then true
           when 'own' then coalesce(app.is_my_patient(p_org, p_patient_id), false)
           else false
         end;
end;
$$;

revoke all on function app.patient_in_scope(uuid, uuid) from public, anon, authenticated, service_role;
-- Sem grant para a sessão: só funções security definer (como dono) a chamam.

-- D. sale_summary: o id do paciente segue o nome (nulo fora do alcance).
create or replace function public.sale_summary(p_org uuid, p_sale_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_money boolean;
  v_total boolean;
  v_today date;
  v_sale jsonb;
  v_balance jsonb;
  v_installments jsonb;
begin
  if p_org is null or p_sale_id is null
     or (p_org in (select app.user_org_ids())) is not true
     or not (app.has_permission(p_org, 'sales.view')
             or app.has_permission(p_org, 'patients.packages_view')) then
    return null;
  end if;

  v_money := app.has_permission(p_org, 'finance.view');
  v_total := v_money or app.has_permission(p_org, 'sales.finance_view')
             or app.has_permission(p_org, 'patients.finance_view');

  select jsonb_build_object(
           'sale_id', s.id,
           -- Id e nome do paciente só no alcance de quem pede (1.32-J3).
           'patient_id', case when app.patient_in_scope(p_org, p.id) then s.patient_id end,
           'patient_name', case when app.patient_in_scope(p_org, p.id) then p.full_name end,
           'service_id', s.service_id,
           'service_name', sv.name,
           'kind', s.kind,
           'quantity', s.quantity,
           'total_cents', case when v_total then s.total_cents end,
           'payment_mode', s.payment_mode,
           'sold_on', s.sold_on,
           'cancelled_at', s.cancelled_at)
    into v_sale
    from public.sales s
    join public.patients p on p.id = s.patient_id and p.organization_id = s.organization_id
    join public.services sv on sv.id = s.service_id and sv.organization_id = s.organization_id
   where s.id = p_sale_id and s.organization_id = p_org;
  if not found then
    return null;
  end if;

  select (now() at time zone o.timezone)::date into v_today
    from public.organizations o where o.id = p_org;

  select jsonb_build_object(
           'quantity', b.quantity, 'consumed', b.consumed, 'scheduled', b.scheduled,
           'remaining', b.remaining, 'unscheduled', b.unscheduled)
    into v_balance
    from public.sale_balances(p_org, array[p_sale_id]) b;

  select coalesce(jsonb_agg(
           jsonb_build_object(
             'n', coalesce(e.installment_number, 1),
             'count', coalesce(e.installment_count, 1),
             'state', case
               when e.status = 'paid' then 'paid'
               when e.due_date < v_today then 'overdue'
               else 'upcoming'
             end)
           || case when v_money
                then jsonb_build_object('amount_cents', e.amount_cents, 'due_date', e.due_date)
                else '{}'::jsonb end
           order by coalesce(e.installment_number, 1), e.due_date, e.id), '[]'::jsonb)
    into v_installments
    from public.finance_entries e
   where e.organization_id = p_org and e.sale_id = p_sale_id;

  return v_sale || jsonb_build_object('balance', v_balance, 'installments', v_installments);
end;
$$;

-- A. Valores da venda (preço cheio, desconto, total, valor por sessão) pela função: só com
-- sales.finance_view, só da clínica da sessão. Sem a permissão (ou sem a venda), nenhuma linha.
create or replace function public.sale_amounts(p_org uuid, p_sale_id uuid)
returns table (full_price_cents bigint, discount_cents bigint, total_cents bigint, unit_price_cents bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or p_sale_id is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.view')
     or not app.has_permission(p_org, 'sales.finance_view') then
    return;
  end if;
  return query
    select s.full_price_cents, s.discount_cents, s.total_cents, s.unit_price_cents
      from public.sales s
     where s.id = p_sale_id and s.organization_id = p_org;
end;
$$;

revoke all on function public.sale_amounts(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.sale_amounts(uuid, uuid) to authenticated;

-- register_sale roda como quem chama: lê só as colunas sem valor (antes lia s.*).
create or replace function public.register_sale(
  p_org uuid, p_sale jsonb, p_installments jsonb, p_appointments jsonb,
  p_link_appointment_id uuid default null, p_link_seen_updated_at timestamptz default null
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_inst jsonb := coalesce(nullif(p_installments, 'null'::jsonb), '[]'::jsonb);
  v_appts jsonb := coalesce(nullif(p_appointments, 'null'::jsonb), '[]'::jsonb);
  v_request uuid;
  v_sale_id uuid;
  v_mode text;
  v_patient uuid;
  v_service uuid;
  v_kind text;
  v_owner uuid;
begin
  if p_org is null or p_sale is null or jsonb_typeof(p_sale) <> 'object'
     or jsonb_typeof(v_inst) <> 'array' or jsonb_typeof(v_appts) <> 'array' then
    raise exception using errcode = '22023', message = 'invalid_sale';
  end if;
  v_request := nullif(p_sale ->> 'client_request_id', '')::uuid;
  if v_request is null then
    raise exception using errcode = '22023', message = 'invalid_sale';
  end if;

  -- Um envio por vez de cada pedido: quem esperou já enxerga o que o outro gravou.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'sale_request:' || p_org::text || ':' || v_request::text, 0));
  select s.id into v_sale_id
    from public.sales s
   where s.organization_id = p_org and s.client_request_id = v_request;
  if found then
    return v_sale_id;
  end if;

  v_mode := p_sale ->> 'payment_mode';
  if v_mode = 'per_session' and jsonb_array_length(v_inst) > 0 then
    raise exception using errcode = '22023', message = 'installments_mismatch';
  end if;

  insert into public.sales (
    organization_id, patient_id, service_id, kind, quantity, plan_months, period_start,
    period_end, valid_until, full_price_cents, discount_cents, total_cents, unit_price_cents,
    payment_mode, payment_method, sales_owner_user_id, client_request_id, service_pack_id,
    professional_user_id)
  select p_org, s.patient_id, s.service_id, s.kind, s.quantity, s.plan_months, s.period_start,
         s.period_end, s.valid_until, s.full_price_cents, coalesce(s.discount_cents, 0),
         s.total_cents, s.unit_price_cents, s.payment_mode, s.payment_method,
         s.sales_owner_user_id, s.client_request_id, s.service_pack_id, s.professional_user_id
    from jsonb_to_record(p_sale) as s (
      patient_id uuid, service_id uuid, kind text, quantity integer, plan_months smallint,
      period_start date, period_end date, valid_until date, full_price_cents bigint,
      discount_cents bigint, total_cents bigint, unit_price_cents bigint, payment_mode text,
      payment_method text, sales_owner_user_id uuid, client_request_id uuid, service_pack_id uuid,
      professional_user_id uuid)
  returning id into v_sale_id;

  if v_mode in ('upfront', 'installments') then
    perform app.create_sale_entries(
      p_org, v_sale_id, v_inst, coalesce((p_sale ->> 'first_paid')::boolean, false));
  end if;

  -- Antes dos novos horários: o atendimento ligado já ocupa uma sessão quando eles são contados.
  if p_link_appointment_id is not null then
    if exists (select 1 from public.appointments a
                where a.id = p_link_appointment_id and a.organization_id = p_org
                  and a.status = 'cancelled') then
      raise exception using errcode = '22023', message = 'appointment_cancelled';
    end if;
    -- Com o instante que a tela viu: se outra pessoa já mexeu, nada é vendido.
    perform public.move_appointment_to_sale(
      p_org, p_link_appointment_id, v_sale_id, p_link_seen_updated_at);
  end if;

  if jsonb_array_length(v_appts) > 0 then
    select s.patient_id, s.service_id, s.kind, s.sales_owner_user_id
      into v_patient, v_service, v_kind, v_owner
      from public.sales s where s.id = v_sale_id and s.organization_id = p_org;
    insert into public.appointments (
      organization_id, patient_id, service_id, room_id, professional_user_id, starts_at,
      duration_min, charge_kind, sale_id, sales_owner_user_id)
    select p_org, v_patient, v_service, a.room_id, a.professional_user_id,
           a.starts_at, sv.duration_min, v_kind, v_sale_id, v_owner
      from jsonb_to_recordset(v_appts) as a (
        room_id uuid, professional_user_id uuid, starts_at timestamptz)
      join public.services sv
        on sv.id = v_service and sv.organization_id = p_org;
  end if;

  return v_sale_id;
end;
$$;

-- A sessão lê da tabela só as colunas sem valor (a escrita continua como antes).
revoke select on table public.sales from authenticated;
grant select (
  id, organization_id, patient_id, service_id, kind, quantity, plan_months, period_start,
  period_end, valid_until, payment_mode, payment_method, sales_owner_user_id, sold_on,
  cancelled_at, cancel_reason, client_request_id, created_by, created_at, service_pack_id,
  professional_user_id, updated_at
) on public.sales to authenticated;

-- C. Financeiro: o nome do paciente some só para quem tem "Ver pacientes" com alcance "só os meus"
-- e o paciente não é dele. Quem tem o financeiro sem "Ver pacientes" nenhum continua vendo o nome
-- (o financeiro e o recibo precisam de quem pagou). Nas vendas vale app.patient_in_scope.
create or replace function app.finance_patient_visible(p_org uuid, p_patient_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_org is null or p_patient_id is null then
    return false;
  end if;
  if app.permission_scope(p_org, 'patients.view') = 'own' then
    return coalesce(app.is_my_patient(p_org, p_patient_id), false);
  end if;
  return true;
end;
$$;

revoke all on function app.finance_patient_visible(uuid, uuid) from public, anon, authenticated, service_role;
-- Sem grant para a sessão: só funções security definer (como dono) a chamam.

create or replace function public.finance_patient_labels(p_org uuid, p_ids uuid[])
returns table (id uuid, full_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'finance.view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  return query
    select p.id, case when app.finance_patient_visible(p_org, p.id) then p.full_name end
      from public.patients p
     where p.organization_id = p_org
       and p.id = any (p_ids)
       and exists (select 1 from public.finance_entries e
                    where e.organization_id = p_org and e.patient_id = p.id);
end;
$$;

-- Recibo: quem pagou (nome, número fiscal e seguro) some só no caso "só os meus" com paciente alheio.
create or replace function public.finance_receipt(p_org uuid, p_entry_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patient uuid;
  v_result jsonb;
begin
  if p_org is null or p_entry_id is null
     or (p_org in (select app.user_org_ids())) is not true
     or not (app.has_permission(p_org, 'finance.view')
             or app.has_permission(p_org, 'patients.finance_view')) then
    raise exception using errcode = '22023', message = 'receipt_unavailable';
  end if;

  select p.id,
         jsonb_build_object(
           'clinic', jsonb_build_object(
             'name', coalesce(nullif(btrim(cp.trade_name), ''), nullif(btrim(cp.legal_name), ''), o.name),
             'tax_id', cp.tax_id,
             'email', cp.email,
             'city', cp.city,
             'address', nullif(concat_ws(', ',
               nullif(btrim(cp.street), ''), nullif(btrim(cp.street_number), ''),
               nullif(btrim(cp.complement), ''), nullif(btrim(cp.district), ''),
               nullif(btrim(cp.city), ''), nullif(btrim(cp.state), ''),
               nullif(btrim(cp.postal_code), '')), '')),
           'payer', case
             when not app.finance_patient_visible(p_org, p.id)
               then jsonb_build_object('name', null, 'tax_id', null, 'insurance', null)
             when nullif(btrim(p.billing_name), '') is not null
               then jsonb_build_object('name', p.billing_name, 'tax_id', p.billing_tax_id)
                    || jsonb_build_object('insurance', case when i.id is not null
                         then jsonb_build_object('name', i.name, 'number', p.insurance_number) end)
             else jsonb_build_object('name', p.full_name, 'tax_id', p.tax_id)
                    || jsonb_build_object('insurance', case when i.id is not null
                         then jsonb_build_object('name', i.name, 'number', p.insurance_number) end)
           end,
           'description', e.description,
           'amount_cents', e.amount_cents,
           'currency', o.currency,
           'timezone', o.timezone,
           'paid_at', e.paid_at,
           'paid_method', e.paid_method,
           'method_name', m.name)
    into v_patient, v_result
    from public.finance_entries e
    join public.organizations o on o.id = e.organization_id
    join public.patients p
      on p.id = e.patient_id and p.organization_id = e.organization_id
    left join public.insurances i
      on i.id = p.insurance_id and i.organization_id = p.organization_id
    left join public.clinic_profiles cp on cp.organization_id = e.organization_id
    left join public.org_payment_methods m
      on m.organization_id = e.organization_id and m.method_key = e.paid_method
   where e.id = p_entry_id and e.organization_id = p_org
     and e.kind = 'income' and e.status = 'paid';
  if not found then
    raise exception using errcode = '22023', message = 'receipt_unavailable';
  end if;

  perform public.log_event(p_org, 'print', 'public.finance_entries', p_entry_id::text, v_patient,
                           jsonb_build_object('event', 'finance.receipt_print'));
  return v_result;
end;
$$;

-- H. Preço de tabela: só o gatilho (security definer, roda como dono) chama.
revoke all on function app.table_single_price(uuid, uuid, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- G1 (conferência de tela da 1.29): ajustar o total da venda não muda mais o "Valor cheio".
--  - Total novo <= cheio atual: o cheio fica; desconto = cheio - total novo.
--  - Total novo > cheio atual: cheio = total novo; desconto = 0.
--  - Vale também para o total que resulta de mudar as sessões (venda "por atendimento").
--  - Mudar as sessões: o cheio vai na mesma proporção (cheio x sessões novas / antigas, arredondado
--    ao centavo) antes da regra acima; o desconto é o que sobra.
-- O gatilho de update passa a aceitar a mudança do desconto durante o ajuste (senha da 1.10d).
-- Cópias de app.sales_before_update e public.adjust_sale da 20261208001750, só com essa mudança.
-- ---------------------------------------------------------------------------
create or replace function app.sales_before_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cancel boolean;
  v_edit boolean;
  v_adjusting boolean;
begin
  if new.sold_on is distinct from old.sold_on then
    raise exception using errcode = '23514', message = 'sale_date_locked';
  end if;
  v_adjusting := exists (select 1 from app.sale_adjust_tokens t
                          where t.sale_id = old.id and t.txid = txid_current());
  if v_adjusting then
    -- 1.29: o ajuste da venda (public.adjust_sale) também muda a quantidade de sessões.
    -- 1.32: e o desconto (o "Valor cheio" fica e a diferença do total novo vira desconto).
    if (new.patient_id, new.service_id, new.kind, new.plan_months,
        new.period_start, new.period_end, new.payment_mode,
        new.payment_method, new.service_pack_id)
       is distinct from
       (old.patient_id, old.service_id, old.kind, old.plan_months,
        old.period_start, old.period_end, old.payment_mode,
        old.payment_method, old.service_pack_id) then
      raise exception using errcode = '23514', message = 'sale_amount_locked';
    end if;
  elsif (new.patient_id, new.service_id, new.kind, new.quantity, new.plan_months, new.period_start,
         new.period_end, new.full_price_cents, new.discount_cents, new.total_cents,
         new.unit_price_cents, new.payment_mode, new.payment_method, new.service_pack_id,
         new.professional_user_id)
        is distinct from
        (old.patient_id, old.service_id, old.kind, old.quantity, old.plan_months, old.period_start,
         old.period_end, old.full_price_cents, old.discount_cents, old.total_cents,
         old.unit_price_cents, old.payment_mode, old.payment_method, old.service_pack_id,
         old.professional_user_id) then
    raise exception using errcode = '23514', message = 'sale_amount_locked';
  end if;
  -- Venda cancelada não muda mais.
  if old.cancelled_at is not null then
    if (to_jsonb(new) - 'updated_at') is distinct from (to_jsonb(old) - 'updated_at') then
      raise exception using errcode = '23514', message = 'sale_cancelled';
    end if;
    return new;
  end if;

  v_cancel := new.cancelled_at is distinct from old.cancelled_at
              or new.cancel_reason is distinct from old.cancel_reason;
  v_edit := new.sales_owner_user_id is distinct from old.sales_owner_user_id
            or new.valid_until is distinct from old.valid_until;
  if not app.is_trusted_db_role() then
    if v_cancel and not app.has_permission(old.organization_id, 'sales.cancel') then
      raise exception using errcode = '42501', message = 'forbidden';
    end if;
    if v_edit and not app.has_permission(old.organization_id, 'sales.edit') then
      raise exception using errcode = '42501', message = 'forbidden';
    end if;
    if new.cancelled_at is not null then
      new.cancelled_at := now();
    end if;
  end if;
  return new;
end;
$$;

revoke all on function app.sales_before_update() from public, anon, authenticated, service_role;

create or replace function public.adjust_sale(
  p_org uuid, p_sale_id uuid, p_total_cents bigint, p_quantity integer, p_reason text,
  p_expected_updated_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.sales;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_total bigint;
  v_qty integer;
  v_unit bigint;
  v_used integer;
  v_paid bigint;
  v_paid_count integer;
  v_full bigint;
  v_adjustment uuid;
begin
  if p_org is null or p_sale_id is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.edit')
     or (p_total_cents is not null and not app.has_permission(p_org, 'sales.finance_view')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if char_length(v_reason) not between 5 and 200 then
    raise exception using errcode = '22023', message = 'reason_required';
  end if;
  if p_total_cents is not null and p_total_cents <= 0 then
    raise exception using errcode = '22023', message = 'invalid_total';
  end if;
  if p_quantity is not null and (p_quantity <= 0 or p_quantity > 1000) then
    raise exception using errcode = '22023', message = 'invalid_quantity';
  end if;

  select s.* into v_sale
    from public.sales s
   where s.id = p_sale_id and s.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = '22023', message = 'sale_not_found';
  end if;
  if v_sale.cancelled_at is not null then
    raise exception using errcode = '23514', message = 'sale_cancelled';
  end if;
  if p_expected_updated_at is null or v_sale.updated_at <> p_expected_updated_at then
    raise exception using errcode = '22023', message = 'sale_changed';
  end if;

  v_total := coalesce(p_total_cents, v_sale.total_cents);
  v_qty := coalesce(p_quantity, v_sale.quantity);
  if v_sale.kind = 'plan' and v_qty <> v_sale.quantity then
    raise exception using errcode = '23514', message = 'plan_quantity_locked';
  end if;
  if v_total = v_sale.total_cents and v_qty = v_sale.quantity then
    raise exception using errcode = '22023', message = 'nothing_to_change';
  end if;

  if v_qty <> v_sale.quantity then
    select count(*)::integer into v_used
      from public.appointments a
     where a.organization_id = p_org and a.sale_id = p_sale_id
       and a.status in ('done', 'no_show', 'scheduled');
    if v_qty < v_used then
      raise exception using errcode = '23514', message = 'quantity_below_used';
    end if;
  end if;

  v_unit := v_sale.unit_price_cents;

  insert into app.sale_adjust_tokens (sale_id, txid) values (p_sale_id, txid_current())
  on conflict do nothing;

  if v_sale.payment_mode = 'per_session' then
    -- Só os lançamentos das sessões (ligados a atendimento); lançamento à mão na venda (taxa,
    -- "Novo lançamento") não é sessão paga nem tem o valor reescrito.
    select coalesce(sum(e.amount_cents), 0), count(*)::integer
      into v_paid, v_paid_count
      from public.finance_entries e
     where e.organization_id = p_org and e.sale_id = p_sale_id and e.status = 'paid'
       and e.appointment_id is not null;
    if v_qty < v_paid_count then
      raise exception using errcode = '23514', message = 'quantity_below_used';
    end if;
    if v_total <> v_sale.total_cents then
      -- Total novo: o que falta pagar é repartido pelas sessões ainda não pagas.
      if v_total < v_paid then
        raise exception using errcode = '23514', message = 'total_below_received';
      end if;
      if v_qty - v_paid_count <= 0 then
        raise exception using errcode = '23514', message = 'total_below_received';
      end if;
      v_unit := (v_total - v_paid) / (v_qty - v_paid_count);
      if v_unit <= 0 then
        raise exception using errcode = '23514', message = 'pending_too_small';
      end if;
      v_total := v_paid + v_unit * (v_qty - v_paid_count);
    else
      -- Só as sessões mudaram: cada uma vale o mesmo e o total acompanha.
      v_total := v_sale.total_cents + v_unit * (v_qty - v_sale.quantity);
      if v_total < v_paid or v_total <= 0 then
        raise exception using errcode = '23514', message = 'total_below_received';
      end if;
    end if;
  else
    if v_total <> v_sale.total_cents then
      perform app.redistribute_sale_pending(p_org, p_sale_id, v_total);
    end if;
    v_unit := v_total / v_qty;
  end if;

  -- Mudar as sessões leva o cheio na mesma proporção (senão +1 sessão zeraria o desconto e
  -- -1 sessão criaria um desconto falso). Só o total: o cheio fica.
  if v_qty <> v_sale.quantity then
    v_full := round(v_sale.full_price_cents::numeric * v_qty / v_sale.quantity)::bigint;
  else
    v_full := v_sale.full_price_cents;
  end if;
  -- Total novo até o cheio: o cheio fica e a diferença é desconto; acima dele, o cheio
  -- passa a ser o total e o desconto zera (1.32, conferência de tela da 1.29).
  v_full := greatest(v_full, v_total);

  update public.sales s
     set total_cents = v_total,
         full_price_cents = v_full,
         discount_cents = v_full - v_total,
         quantity = v_qty,
         unit_price_cents = v_unit
   where s.id = p_sale_id and s.organization_id = p_org;

  if v_sale.payment_mode = 'per_session' and v_unit <> v_sale.unit_price_cents then
    update public.finance_entries e
       set amount_cents = v_unit
     where e.organization_id = p_org and e.sale_id = p_sale_id and e.status = 'pending'
       and e.appointment_id is not null and e.amount_cents <> v_unit;
  end if;

  insert into public.sale_adjustments (organization_id, sale_id, kind, before, after, reason)
  values (p_org, p_sale_id,
          case when v_qty <> v_sale.quantity then 'quantity' else 'price' end,
          jsonb_build_object('quantity', v_sale.quantity,
                             'total_cents', v_sale.total_cents,
                             'unit_price_cents', v_sale.unit_price_cents),
          jsonb_build_object('quantity', v_qty,
                             'total_cents', v_total,
                             'unit_price_cents', v_unit),
          v_reason)
  returning id into v_adjustment;

  delete from app.sale_adjust_tokens t where t.sale_id = p_sale_id and t.txid = txid_current();
  return v_adjustment;
end;
$$;

comment on function public.adjust_sale(uuid, uuid, bigint, integer, text, timestamptz) is
  'Ajusta total e/ou sessões da venda com justificativa e histórico; o recebido não muda.';

revoke all on function public.adjust_sale(uuid, uuid, bigint, integer, text, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.adjust_sale(uuid, uuid, bigint, integer, text, timestamptz)
  to authenticated;

-- ---------------------------------------------------------------------------
-- I (1.32 PR 2): cancelar a venda desmarca os atendimentos futuros dela (decisão do dono, 08/12);
-- trocar o profissional segue a regra do valor cheio do G1.
-- ---------------------------------------------------------------------------

-- Motivo de sistema "Venda cancelada": como o "Paciente excluído", não se escolhe nem se edita.
alter table public.appointment_status_reasons
  drop constraint appointment_status_reasons_system_key_check;
alter table public.appointment_status_reasons
  add constraint appointment_status_reasons_system_key_check
  check (system_key in ('patient_archived', 'sale_cancelled'));

-- Cópia de app.seed_org_appointment_status_reasons da 20261208000800 (o despachante
-- app.seed_clinic_defaults a chama): os 8 motivos e o de sistema só em clínica sem nenhum, como
-- antes; o "Venda cancelada" entra em toda clínica que ainda não o tem (retroativo e idempotente).
-- Se a clínica já tem um motivo ativo com esse nome, o de sistema leva "(sistema)" no fim (ou
-- "(sistema 2)"... se esse também já existir).
create or replace function app.seed_org_appointment_status_reasons(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_label text := 'Venda cancelada';
  v_n integer := 0;
begin
  if not exists (select 1 from public.appointment_status_reasons r where r.organization_id = p_org) then
    insert into public.appointment_status_reasons
      (organization_id, sort, label, applies_no_show, applies_cancelled, system_key)
    values
      (p_org, 1, 'Esqueceu', true, false, null),
      (p_org, 2, 'Não avisou / sem contato', true, false, null),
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

select app.seed_org_appointment_status_reasons(id) from public.organizations;

-- Cópia de app.appointments_status_reason da 20261208000800, com o segundo motivo de sistema:
-- "Venda cancelada" só vale dentro do cancelamento da própria venda (public.cancel_sale).
create or replace function app.appointments_status_reason()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason record;
  v_origin text;
begin
  if new.status in ('scheduled', 'done') then
    new.status_reason_id := null;
    new.status_reason := null;
    return new;
  end if;

  new.status_reason := nullif(btrim(new.status_reason), '');

  if tg_op = 'UPDATE' and new.status = old.status
     and new.status_reason_id is not distinct from old.status_reason_id then
    return new;
  end if;

  -- Manutenção direta no banco (migração, ajuste à mão): sem pessoa, agente nem assistente.
  select w.origin into v_origin from app.write_actor() w;
  if auth.uid() is null
     and coalesce(nullif(current_setting('role', true), 'none'), session_user::text)
         in ('postgres', 'supabase_admin')
     and v_origin is distinct from 'ai_agent' and v_origin is distinct from 'assistant' then
    return new;
  end if;
  -- Quem não é da clínica é recusado pelas outras regras, sem saber nada da lista.
  if auth.uid() is not null and new.organization_id not in (select app.user_org_ids()) then
    return new;
  end if;

  if new.status_reason_id is null then
    raise exception using errcode = '23514', message = 'status_reason_required';
  end if;
  select r.active, r.applies_no_show, r.applies_cancelled, r.system_key into v_reason
    from public.appointment_status_reasons r
   where r.id = new.status_reason_id and r.organization_id = new.organization_id;
  if not found
     or not v_reason.active
     or not (case new.status when 'no_show' then v_reason.applies_no_show
                             else v_reason.applies_cancelled end)
     -- Os de sistema só valem dentro da exclusão do próprio paciente ou do cancelamento da
     -- própria venda.
     or (v_reason.system_key = 'patient_archived'
         and current_setting('app.archiving_patient', true) is distinct from new.patient_id::text)
     or (v_reason.system_key = 'sale_cancelled'
         and (new.sale_id is null
              or current_setting('app.cancelling_sale', true) is distinct from new.sale_id::text))
     or (v_reason.system_key is not null
         and v_reason.system_key not in ('patient_archived', 'sale_cancelled')) then
    raise exception using errcode = '23514', message = 'status_reason_invalid';
  end if;
  return new;
end;
$$;

revoke all on function app.appointments_status_reason()
  from public, anon, authenticated, service_role;

-- Quantos atendimentos o cancelamento vai desmarcar (a janela mostra antes de confirmar).
-- Mesma permissão de quem cancela; venda de outra clínica conta zero.
create or replace function public.sale_future_appointments_count(p_org uuid, p_sale_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_org is null or p_sale_id is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.cancel') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return (select count(*)::integer
            from public.appointments a
           where a.organization_id = p_org and a.sale_id = p_sale_id
             and a.status = 'scheduled' and a.starts_at > now());
end;
$$;

revoke all on function public.sale_future_appointments_count(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.sale_future_appointments_count(uuid, uuid) to authenticated;

-- Cancela a venda e desmarca os atendimentos futuros ainda agendados dela, com o motivo de sistema
-- "Venda cancelada"; realizados, faltas e os que já passaram ficam. A cobrança pendente de cada
-- atendimento desmarcado segue o gatilho de sempre (app.appointments_charge_sync) e os lançamentos
-- pendentes da venda somem pelo gatilho do cancelamento. Tudo na mesma transação.
-- Security definer (antes era invoker): com invoker, a política de linha escondia em silêncio os
-- atendimentos de outro profissional de quem tem a agenda "só os meus", e a venda seria cancelada
-- com atendimento marcado. Agora todos entram no update, e as regras da agenda
-- (app.guard_appointment_update) continuam valendo com a sessão de quem pede: sem a permissão de
-- mudar a situação, o cancelamento inteiro é recusado ('forbidden').
create or replace function public.cancel_sale(p_org uuid, p_sale_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cancelled timestamptz;
  v_reason uuid;
begin
  if p_org is null or p_sale_id is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.cancel') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  select s.cancelled_at into v_cancelled
    from public.sales s
   where s.id = p_sale_id and s.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = '22023', message = 'sale_not_found';
  end if;
  if v_cancelled is not null then
    raise exception using errcode = '22023', message = 'sale_already_cancelled';
  end if;

  select r.id into v_reason
    from public.appointment_status_reasons r
   where r.organization_id = p_org and r.system_key = 'sale_cancelled';

  perform set_config('app.cancelling_sale', p_sale_id::text, true);
  update public.appointments a
     set status = 'cancelled', status_reason_id = v_reason, status_reason = null
   where a.organization_id = p_org and a.sale_id = p_sale_id
     and a.status = 'scheduled' and a.starts_at > now();
  perform set_config('app.cancelling_sale', '', true);

  update public.sales s
     set cancelled_at = now(), cancel_reason = left(nullif(btrim(p_reason), ''), 200)
   where s.id = p_sale_id and s.organization_id = p_org;
end;
$$;

revoke all on function public.cancel_sale(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.cancel_sale(uuid, uuid, text) to authenticated;

-- Troca de profissional (cópia da 20261208001750): o valor cheio segue a regra do G1.
create or replace function public.change_sale_professional(
  p_org uuid, p_sale_id uuid, p_new_user uuid, p_new_total_cents bigint, p_reason text,
  p_expected_updated_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.sales;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_total bigint;
  v_unit bigint;
  v_paid bigint;
  v_paid_count integer;
  v_adjustment uuid;
begin
  if p_org is null or p_sale_id is null or p_new_user is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.change_professional')
     or (p_new_total_cents is not null and not app.has_permission(p_org, 'sales.finance_view')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if char_length(v_reason) not between 5 and 200 then
    raise exception using errcode = '22023', message = 'reason_required';
  end if;
  if p_new_total_cents is not null and p_new_total_cents <= 0 then
    raise exception using errcode = '22023', message = 'invalid_total';
  end if;

  select s.* into v_sale
    from public.sales s
   where s.id = p_sale_id and s.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = '22023', message = 'sale_not_found';
  end if;
  if v_sale.cancelled_at is not null then
    raise exception using errcode = '23514', message = 'sale_cancelled';
  end if;
  if p_expected_updated_at is null or v_sale.updated_at <> p_expected_updated_at then
    raise exception using errcode = '22023', message = 'sale_changed';
  end if;
  if v_sale.kind <> 'package' or not app.service_priced_per_professional(p_org, v_sale.service_id) then
    raise exception using errcode = '23514', message = 'sale_not_bound';
  end if;
  if not exists (select 1 from public.service_professionals sp
                  where sp.organization_id = p_org and sp.service_id = v_sale.service_id
                    and sp.user_id = p_new_user) then
    raise exception using errcode = '23514', message = 'professional_not_in_service';
  end if;
  if not exists (select 1 from public.memberships m
                  where m.organization_id = p_org and m.user_id = p_new_user
                    and m.status = 'active' and m.collaborator_type = 'health_professional') then
    raise exception using errcode = '23514', message = 'not_a_professional';
  end if;

  v_total := coalesce(p_new_total_cents, v_sale.total_cents);
  v_unit := v_sale.unit_price_cents;

  insert into app.sale_adjust_tokens (sale_id, txid) values (p_sale_id, txid_current())
  on conflict do nothing;

  if v_sale.payment_mode = 'per_session' then
    select coalesce(sum(e.amount_cents), 0), count(*)::integer
      into v_paid, v_paid_count
      from public.finance_entries e
     where e.organization_id = p_org and e.sale_id = p_sale_id and e.status = 'paid'
       and e.appointment_id is not null;
    if v_total < v_paid then
      raise exception using errcode = '23514', message = 'total_below_received';
    end if;
    if v_total <> v_sale.total_cents then
      if v_sale.quantity - v_paid_count <= 0 then
        raise exception using errcode = '23514', message = 'total_below_received';
      end if;
      v_unit := (v_total - v_paid) / (v_sale.quantity - v_paid_count);
      -- Valor por sessão zerado deixaria as sessões restantes de graça sem ninguém ver.
      if v_unit <= 0 then
        raise exception using errcode = '23514', message = 'pending_too_small';
      end if;
      -- O total é o que de fato será cobrado (o resto da divisão não some).
      v_total := v_paid + v_unit * (v_sale.quantity - v_paid_count);
      if v_total <= 0 then
        raise exception using errcode = '22023', message = 'invalid_total';
      end if;
    end if;
  elsif v_total <> v_sale.total_cents then
    -- Valor de cada sessão que o painel do atendimento mostra (como na venda nova).
    v_unit := v_total / v_sale.quantity;
  end if;

  update public.sales s
     set professional_user_id = p_new_user,
         total_cents = v_total,
         -- Mesma regra do ajuste (G1): até o cheio, o cheio fica e a diferença é desconto;
         -- acima dele, o cheio passa a ser o total e o desconto zera.
         full_price_cents = greatest(v_sale.full_price_cents, v_total),
         discount_cents = greatest(v_sale.full_price_cents, v_total) - v_total,
         unit_price_cents = v_unit
   where s.id = p_sale_id and s.organization_id = p_org;

  if v_sale.payment_mode = 'per_session' then
    if v_unit > 0 then
      update public.finance_entries e
         set amount_cents = v_unit
       where e.organization_id = p_org and e.sale_id = p_sale_id and e.status = 'pending'
         and e.appointment_id is not null and e.amount_cents <> v_unit;
    else
      delete from public.finance_entries e
       where e.organization_id = p_org and e.sale_id = p_sale_id and e.status = 'pending'
         and e.appointment_id is not null;
    end if;
  elsif v_total <> v_sale.total_cents then
    perform app.redistribute_sale_pending(p_org, p_sale_id, v_total);
  end if;

  -- Os futuros ainda Agendados passam para o novo profissional (como quem chama).
  update public.appointments a
     set professional_user_id = p_new_user
   where a.organization_id = p_org and a.sale_id = p_sale_id
     and a.status = 'scheduled' and a.starts_at > now()
     and a.professional_user_id <> p_new_user;

  insert into public.sale_adjustments (organization_id, sale_id, kind, before, after, reason)
  values (p_org, p_sale_id,
          case when p_new_user is distinct from v_sale.professional_user_id then 'professional' else 'price' end,
          jsonb_build_object('professional_user_id', v_sale.professional_user_id,
                             'total_cents', v_sale.total_cents,
                             'unit_price_cents', v_sale.unit_price_cents),
          jsonb_build_object('professional_user_id', p_new_user,
                             'total_cents', v_total,
                             'unit_price_cents', v_unit),
          v_reason)
  returning id into v_adjustment;

  delete from app.sale_adjust_tokens t where t.sale_id = p_sale_id and t.txid = txid_current();
  return v_adjustment;
end;
$$;

revoke all on function public.change_sale_professional(uuid, uuid, uuid, bigint, text, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.change_sale_professional(uuid, uuid, uuid, bigint, text, timestamptz)
  to authenticated;
