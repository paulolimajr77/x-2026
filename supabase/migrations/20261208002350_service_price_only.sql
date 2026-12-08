-- Tarefa 1.33 parte 2: sem preço por profissional. O preço é o do serviço (avulso e packs); a
-- lista de profissionais do serviço diz só quem faz.
--
-- Origem de cada função recriada (copiada da versão vigente e alterada):
--  - app.service_priced_per_professional: 20261208001000_service_professionals.sql:254
--  - app.table_single_price:              20261208001760_security_fixes.sql:186 (sem GRANT, como
--                                         ficou em 20261208001760:979)
--  - app.sales_check_pack:                20261208002300_pack_only.sql:271
--  - app.sales_check_professional:        20261208002300_pack_only.sql:312
--  - public.save_service (6 args):        20261208002300_pack_only.sql:89
--  - public.change_sale_professional:     20261208002300_pack_only.sql:661
--  - NÃO recriadas: app.check_appointment_service_professional e public.charge_options
--    (20261208001000) perguntam à app.service_priced_per_professional, que agora diz "não": a
--    sessão não prende (sale_bound_professional não dispara) e o Agendar recebe profissional nulo.
--
-- Vendas que já existem não mudam (o profissional gravado nelas fica, sem efeito).

-- ---------------------------------------------------------------------------
-- Nenhum serviço tem preço por profissional (assinatura mantida para quem chama)
-- ---------------------------------------------------------------------------
create or replace function app.service_priced_per_professional(p_org uuid, p_service_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select false
$$;

revoke all on function app.service_priced_per_professional(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function app.service_priced_per_professional(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Preço de tabela do avulso: o do serviço, para qualquer profissional
-- ---------------------------------------------------------------------------
create or replace function app.table_single_price(p_org uuid, p_service_id uuid, p_user_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select s.single_price_cents from public.services s
   where s.organization_id = p_org and s.id = p_service_id
$$;

revoke all on function app.table_single_price(uuid, uuid, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Venda de pacote: o pack do serviço prende quantidade e valor, só ao criar a venda (insert). O
-- valor da sessão é floor(total / sessões): é o que cada atendimento cobra
-- (app.sale_session_amount), por isso não vem livre de quem vende.
-- Security invoker: o pack lido é o que a RLS de quem vende deixa ver.
-- ---------------------------------------------------------------------------
create or replace function app.sales_check_pack()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_pack public.service_packs;
begin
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

-- ---------------------------------------------------------------------------
-- A venda não guarda profissional. Se vier um num pacote, ele tem de fazer o serviço (conferido
-- antes de zerar). security definer: só olha para quem pode vender; senão a RLS recusa a linha.
-- ---------------------------------------------------------------------------
create or replace function app.sales_check_professional()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind = 'package' and new.professional_user_id is not null then
    if not app.is_trusted_db_role()
       and ((new.organization_id in (select app.user_org_ids())) is not true
            or not app.has_permission(new.organization_id, 'sales.create')) then
      return new;
    end if;
    if exists (select 1 from public.service_professionals sp
                where sp.organization_id = new.organization_id and sp.service_id = new.service_id)
       and not exists (select 1 from public.service_professionals sp
                        where sp.organization_id = new.organization_id
                          and sp.service_id = new.service_id
                          and sp.user_id = new.professional_user_id) then
      raise exception using errcode = '23514', message = 'professional_not_in_service';
    end if;
  end if;
  new.professional_user_id := null;
  return new;
end;
$$;

revoke all on function app.sales_check_professional() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- save_service: p_professionals grava só quem faz; preços recebidos são ignorados.
-- ---------------------------------------------------------------------------
create or replace function public.save_service(
  p_org uuid,
  p_service jsonb,
  p_tiers jsonb default '[]'::jsonb,
  p_terms jsonb default '[]'::jsonb,
  p_packs jsonb default null,
  p_professionals jsonb default null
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

revoke all on function public.save_service(uuid, jsonb, jsonb, jsonb, jsonb, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.save_service(uuid, jsonb, jsonb, jsonb, jsonb, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Troca de profissional: nenhuma venda é presa, então sempre recusa. Quem não é da clínica ou não
-- ajusta venda (mesma conferência do adjust_sale, mais sales.view) continua recebendo forbidden.
-- ---------------------------------------------------------------------------
create or replace function public.change_sale_professional(
  p_org uuid, p_sale_id uuid, p_new_user uuid, p_new_total_cents bigint, p_reason text,
  p_expected_updated_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_org is null or p_sale_id is null or p_new_user is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'sales.view')
     or not app.has_permission(p_org, 'sales.edit')
     or (p_new_total_cents is not null and not app.has_permission(p_org, 'sales.finance_view')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  raise exception using errcode = '23514', message = 'sale_not_bound';
end;
$$;

revoke all on function public.change_sale_professional(uuid, uuid, uuid, bigint, text, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.change_sale_professional(uuid, uuid, uuid, bigint, text, timestamptz)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Dados: os preços por profissional deixam de existir (todas as clínicas)
-- ---------------------------------------------------------------------------
delete from public.service_pack_prices;
update public.service_professionals set single_price_cents = null where single_price_cents is not null;

-- ---------------------------------------------------------------------------
-- A permissão "Trocar o profissional de um pacote" sai dos perfis e do catálogo
-- ---------------------------------------------------------------------------
delete from public.role_permissions where permission_key = 'sales.change_professional';
delete from public.permission_catalog where key = 'sales.change_professional';
