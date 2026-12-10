-- Tarefa 1.43: o preço de tabela do serviço não sai mais das 6 tabelas de serviço pela API.
-- Antes, quem lia o serviço pela RLS lia também o valor (a tela escondia, a API entregava), mesmo
-- sem "ver valores". Agora a sessão lê dessas tabelas só as colunas sem valor (igual a
-- 20261208002250_appointment_price_columns.sql) e o preço vem de public.service_price_list, só
-- para quem tem finance.view, patients.finance_view, sales.finance_view ou
-- clinic_settings.services_edit, e só da sua clínica. Escrita e políticas não mudam.
--
-- Coluna nova nessas 6 tabelas precisa entrar no grant abaixo.
--
-- Conferido antes do revoke (funções que rodam como quem chama e leem preço):
--  - app.sales_check_pack (gatilho de public.sales; lia service_packs.total_cents e
--    service_plan_terms.monthly_price_cents como quem vende): recriada abaixo como security definer,
--    só lê linhas da clínica da própria venda (new.organization_id).
--  - public.save_service (security invoker): o "on conflict ... where single_price_cents is not
--    null" em service_professionals e o "on conflict do update ... excluded.total_cents" em
--    service_packs liam o preço; recriada abaixo sem o "where" e com update + insert dos packs
--    (cópia de 20261208002400_onda1_fixes_c.sql, só essas duas partes mudam). Os outros comandos dela só escrevem
--    colunas de preço (não precisam de select) e leem services.updated_at.
--  - security definer, NÃO afetadas: app.table_single_price, app.sales_check_professional,
--    app.appointments_price_guard, app.service_packs_guard e app.service_pack_prices_guard
--    (não leem preço), app.service_priced_per_professional.
--  - Nenhuma view nem política lê essas colunas.
--
-- Muda dado de produção: o passo 5 tira sales.create dos perfis que não têm sales.finance_view
-- (precisa do OK do dono, por perfil, ao publicar).

-- ---------------------------------------------------------------------------
-- 1. Preços pela função (só para quem tem permissão de valores ou edita serviços)
-- ---------------------------------------------------------------------------
create or replace function public.service_price_list(p_org uuid)
returns table (kind text, service_id uuid, user_id uuid, pack_id uuid, min_qty integer,
               months integer, cents bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not (app.has_permission(p_org, 'finance.view')
             or app.has_permission(p_org, 'patients.finance_view')
             or app.has_permission(p_org, 'sales.finance_view')
             or app.has_permission(p_org, 'clinic_settings.services_edit')) then
    return;
  end if;
  return query
    select 'single'::text, s.id, null::uuid, null::uuid, null::integer, null::integer,
           s.single_price_cents::bigint
      from public.services s
     where s.organization_id = p_org and s.single_price_cents is not null
    union all
    select 'professional'::text, sp.service_id, sp.user_id, null::uuid, null::integer,
           null::integer, sp.single_price_cents::bigint
      from public.service_professionals sp
     where sp.organization_id = p_org and sp.single_price_cents is not null
    union all
    select 'pack'::text, p.service_id, null::uuid, p.id, null::integer, null::integer,
           p.total_cents::bigint
      from public.service_packs p
     where p.organization_id = p_org
    union all
    select 'pack_user'::text, p.service_id, pp.user_id, pp.pack_id, null::integer, null::integer,
           pp.total_cents::bigint
      from public.service_pack_prices pp
      join public.service_packs p on p.id = pp.pack_id and p.organization_id = pp.organization_id
     where pp.organization_id = p_org
    union all
    select 'tier'::text, t.service_id, null::uuid, null::uuid, t.min_qty::integer, null::integer,
           t.unit_price_cents::bigint
      from public.service_package_tiers t
     where t.organization_id = p_org
    union all
    select 'plan'::text, t.service_id, null::uuid, null::uuid, null::integer, t.months::integer,
           t.monthly_price_cents::bigint
      from public.service_plan_terms t
     where t.organization_id = p_org;
end;
$$;

revoke all on function public.service_price_list(uuid) from public, anon, authenticated, service_role;
grant execute on function public.service_price_list(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Funções que liam preço como quem chama
-- ---------------------------------------------------------------------------
create or replace function app.sales_check_pack()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pack public.service_packs;
  v_per_week integer;
  v_monthly bigint;
  v_term bigint;
  v_days integer;
  v_full bigint;
  v_total bigint;
begin
  if new.kind = 'plan' then
    if new.service_pack_id is not null then
      raise exception using errcode = '23514', message = 'pack_mismatch';
    end if;
    select s.plan_sessions_per_week into v_per_week
      from public.services s
     where s.id = new.service_id and s.organization_id = new.organization_id and s.sells_plan;
    select t.monthly_price_cents into v_term
      from public.service_plan_terms t
     where t.service_id = new.service_id and t.organization_id = new.organization_id
       and t.months = new.plan_months;
    select t.monthly_price_cents into v_monthly
      from public.service_plan_terms t
     where t.service_id = new.service_id and t.organization_id = new.organization_id
       and t.months = 1;
    if v_per_week is null or v_term is null or v_monthly is null or new.plan_months is null then
      raise exception using errcode = '23514', message = 'plan_term_mismatch';
    end if;
    v_full := v_monthly * new.plan_months;
    v_total := v_term * new.plan_months;
    if new.full_price_cents <> v_full or new.total_cents <> v_total
       or new.discount_cents <> v_full - v_total
       or new.unit_price_cents is distinct from new.total_cents / new.quantity then
      raise exception using errcode = '23514', message = 'plan_price_mismatch';
    end if;
    if new.period_start is null
       or new.period_end is distinct from
          ((new.period_start + pg_catalog.make_interval(months => new.plan_months))::date - 1) then
      raise exception using errcode = '23514', message = 'plan_period_mismatch';
    end if;
    v_days := new.period_end - new.period_start + 1;
    if new.quantity < v_per_week * (v_days / 7)
       or new.quantity > v_per_week * ((v_days + 6) / 7) then
      raise exception using errcode = '23514', message = 'plan_quantity_mismatch';
    end if;
    return new;
  end if;

  if new.kind <> 'package' then
    if new.service_pack_id is not null then
      raise exception using errcode = '23514', message = 'pack_mismatch';
    end if;
    return new;
  end if;
  if new.service_pack_id is null then
    raise exception using errcode = '23514', message = 'pack_required';
  end if;
  select p.* into v_pack
    from public.service_packs p
   where p.id = new.service_pack_id and p.organization_id = new.organization_id
     and p.service_id = new.service_id and p.active;
  if not found or v_pack.sessions <> new.quantity then
    raise exception using errcode = '23514', message = 'pack_mismatch';
  end if;
  if new.total_cents <> v_pack.total_cents or new.discount_cents <> 0
     or new.unit_price_cents is distinct from new.total_cents / new.quantity then
    raise exception using errcode = '23514', message = 'pack_price_mismatch';
  end if;
  return new;
end;
$$;

revoke all on function app.sales_check_pack() from public, anon, authenticated, service_role;


create or replace function public.save_service(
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
    -- Sem "on conflict do update": ele lê as colunas de preço, que a sessão não lê mais. Primeiro
    -- atualiza os packs que já existem (mesmo número de sessões), depois cria os que faltam.
    update public.service_packs p
       set total_cents = n.total_cents, active = coalesce(n.active, true), sort = coalesce(n.sort, 0)
      from jsonb_to_recordset(v_packs) as n (sessions integer, total_cents bigint, active boolean, sort integer)
     where p.service_id = v_id and p.organization_id = p_org and p.sessions = n.sessions;
    insert into public.service_packs (organization_id, service_id, sessions, total_cents, active, sort)
    select p_org, v_id, n.sessions, n.total_cents, coalesce(n.active, true), coalesce(n.sort, 0)
      from jsonb_to_recordset(v_packs) as n (sessions integer, total_cents bigint, active boolean, sort integer)
     where not exists (select 1 from public.service_packs p
                        where p.service_id = v_id and p.organization_id = p_org and p.sessions = n.sessions)
     order by coalesce(n.sort, 0);
  end if;

  if v_profs is not null then
    delete from public.service_professionals sp
     where sp.service_id = v_id and sp.organization_id = p_org
       and sp.user_id not in (select x.user_id from jsonb_to_recordset(v_profs) as x (user_id uuid));
    -- Guardar também apaga qualquer sobra de preço por profissional (só vale o do serviço).
    insert into public.service_professionals (organization_id, service_id, user_id)
    select p_org, v_id, x.user_id
      from jsonb_to_recordset(v_profs) as x (user_id uuid)
    -- Sem "where ... is not null": a sessão não lê mais a coluna de preço.
    on conflict (service_id, user_id) do update set single_price_cents = null;
  end if;

  return v_id;
end;
$$;

revoke all on function public.save_service(uuid, jsonb, jsonb, jsonb, jsonb, jsonb, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.save_service(uuid, jsonb, jsonb, jsonb, jsonb, jsonb, timestamptz)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Avulso agendado sem preço nasce com o preço de tabela
-- (cópia de 20261208003000_quality_findings.sql:13; só o bloco "price_cents is null" é novo)
-- ---------------------------------------------------------------------------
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
    if (new.price_cents, new.service_id, new.charge_kind, new.price_note)
       is not distinct from
       (old.price_cents, old.service_id, old.charge_kind, old.price_note) then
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
  -- Avulso sem preço (quem agenda não vê valores): nasce com o preço de tabela do serviço
  -- (o preço por profissional acabou na 1.33). Preço enviado diferente do de tabela segue abaixo.
  if new.price_cents is null then
    new.price_cents := v_table;
    new.price_note := null;
    new.price_changed_by := null;
    new.price_changed_at := null;
    return new;
  end if;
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

-- ---------------------------------------------------------------------------
-- 4. Leitura das 6 tabelas: a sessão não lê mais as colunas de preço
-- ---------------------------------------------------------------------------
revoke select on table public.services, public.service_professionals, public.service_packs,
  public.service_pack_prices, public.service_package_tiers, public.service_plan_terms
  from anon, authenticated;
grant select (
  id, organization_id, name, duration_min, description, is_group_class, sells_single, sells_package,
  sells_plan, package_discount_enabled, plan_sessions_per_week, vat_mode, vat_rate_bp,
  vat_exemption_reason, status, created_at, updated_at
) on public.services to authenticated;
grant select (organization_id, service_id, user_id, created_at, updated_at)
  on public.service_professionals to authenticated;
grant select (id, organization_id, service_id, sessions, active, sort, created_at, updated_at)
  on public.service_packs to authenticated;
grant select (organization_id, pack_id, user_id, created_at, updated_at)
  on public.service_pack_prices to authenticated;
grant select (id, organization_id, service_id, min_qty) on public.service_package_tiers to authenticated;
grant select (organization_id, service_id, months) on public.service_plan_terms to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Venda exige ver os valores: sales.create depende de sales.finance_view
-- Muda dado de produção: perfil com sales.create e sem sales.finance_view perde sales.create
-- (o OK do dono, por perfil, vem antes de publicar).
-- ---------------------------------------------------------------------------
delete from public.role_permissions c
 where c.permission_key = 'sales.create'
   and not exists (select 1 from public.role_permissions f
                    where f.role_id = c.role_id and f.permission_key = 'sales.finance_view');

update public.permission_catalog set depends_on = '{sales.view,sales.finance_view}'
 where key = 'sales.create';

-- Semeadura de clínica nova: o "Profissional" de fábrica nasce sem sales.create
-- (cópia de 20261208001770_courtesy_permission.sql:39, sem a linha da venda).
create or replace function app.seed_default_roles(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prof uuid;
begin
  if p_org is null or not exists (select 1 from public.organizations o where o.id = p_org) then
    raise exception using errcode = '22023', message = 'organization_not_found';
  end if;

  -- Abre a senha de semeadura desta clínica nesta transação (fechada no fim; em erro, o
  -- rollback a desfaz).
  insert into app.role_seed_tokens (organization_id, txid)
  values (p_org, txid_current())
  on conflict do nothing;

  if not exists (select 1 from public.roles r where r.organization_id = p_org and r.is_protected) then
    insert into public.roles (organization_id, name, description, is_protected)
    values (p_org, 'Administrador(a)', 'Acesso total à clínica', true);
  end if;

  if not exists (select 1 from public.roles r where r.organization_id = p_org and r.name = 'Profissional') then
    insert into public.roles (organization_id, name, description, audience)
    values (p_org, 'Profissional', 'Exemplo de perfil para profissional de saúde',
            'health_professional')
    returning id into v_prof;

    insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
    select v_prof, p_org, v.key, v.scope, v.level
      from (values
        ('agenda.view', 'own', null),
        ('agenda.create', 'own', null),
        ('agenda.courtesy', null, null),
        ('agenda.edit', 'own', null),
        ('agenda.delete', 'own', null),
        ('agenda.change_status', 'own', 'free'),
        ('agenda.blocks_create', 'own', null),
        ('agenda.blocks_edit', 'own', null),
        ('agenda.blocks_delete', 'own', null),
        ('patients.view', 'own', null),
        ('patients.create', null, null),
        ('patients.edit', null, null),
        ('patients.appointments_view', null, null),
        ('patients.packages_view', null, null),
        ('patients.documents_view', null, null),
        ('patients.files_view', null, null),
        ('patients.files_manage', null, null),
        ('patients.records_view', 'own', null),
        ('patients.records_create', null, null),
        ('patients.records_edit', null, null),
        ('sales.view', null, null),
        ('finance.commissions_view', 'own', null),
        ('finance.commissions_create', 'own', null)
      ) as v(key, scope, level);
  end if;

  -- Fecha a senha de semeadura.
  delete from app.role_seed_tokens t where t.organization_id = p_org and t.txid = txid_current();
end;
$$;

revoke all on function app.seed_default_roles(uuid) from public, anon, authenticated, service_role;
grant execute on function app.seed_default_roles(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 6. register_sale exige sales.finance_view (cópia de 20261208001760_security_fixes.sql:755)
-- ---------------------------------------------------------------------------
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
  -- Vender exige ver os valores da venda (1.43).
  if (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.finance_view') then
    raise exception using errcode = '42501', message = 'forbidden';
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
