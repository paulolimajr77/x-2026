-- Tarefa 1.10d: serviço por profissional (vale para todas as clínicas).
--
--  - public.service_professionals: quem faz cada serviço, com o preço avulso próprio (nulo = o do
--    serviço). Serviço sem ninguém na lista vale para todos (não quebra o que já existe).
--  - public.service_pack_prices: o valor de cada pack para um profissional da lista; nunca acima
--    de avulso do profissional x sessões.
--  - app.service_priced_per_professional: o serviço tem preço próprio (avulso ou pack) para alguém.
--  - save_service ganha p_professionals (nulo = não mexe; lista = quem faz, com os preços).
--  - sales.professional_user_id: pacote de serviço com preço por profissional fica preso a ele
--    ('sale_professional_required'; o valor cheio é o desse profissional, 'price_mismatch').
--    Preço igual para todos (e plano mensal) não prende: o campo fica vazio.
--  - sales.updated_at: a troca de profissional confere a versão que a tela viu ('sale_changed').
--  - Atendimento: profissional fora da lista do serviço → 'professional_not_in_service'; sessão de
--    venda presa com outro profissional → 'sale_bound_professional'. Só no insert e quando muda
--    profissional, serviço ou venda: linhas antigas que não mudam nada disso passam.
--  - Permissão nova sales.change_professional ("Trocar o profissional de um pacote"). O
--    Administrador tem; os outros perfis nascem sem.
--  - public.change_sale_professional: troca o profissional, move os atendimentos futuros ainda
--    Agendados, ajusta o valor só no que falta pagar e grava public.sale_adjustments (só
--    acréscimo; autor e origem preenchidos pelo banco).
--  - app.redistribute_sale_pending: a diferença do total vai para os pendentes da venda (o último
--    leva o resto do arredondamento); sem pendente, vira um lançamento novo vencendo hoje. Também
--    para a 1.29.
--  - Nada a semear. Vendas e atendimentos que já existem não mudam.

-- ---------------------------------------------------------------------------
-- Permissão nova
-- ---------------------------------------------------------------------------
insert into public.permission_catalog (key, area, label_key, depends_on, restricted, has_scope, levels, sort) values
  ('sales.change_professional', 'sales', 'permissions.sales.change_professional', '{sales.view}', false, false, null, 96);

-- ---------------------------------------------------------------------------
-- Quem faz cada serviço
-- ---------------------------------------------------------------------------
create table public.service_professionals (
  organization_id uuid not null,
  service_id uuid not null,
  -- Sem FK: o histórico sobrevive à saída do usuário. O gatilho confere o vínculo.
  user_id uuid not null,
  -- Nulo = o preço avulso do serviço.
  single_price_cents bigint check (single_price_cents > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (service_id, user_id),
  foreign key (service_id, organization_id)
    references public.services (id, organization_id) on delete cascade
);

create index service_professionals_org_service_idx
  on public.service_professionals (organization_id, service_id);

comment on table public.service_professionals is
  'Quem faz o serviço e o preço avulso próprio (nulo = o do serviço). Sem linhas = todos fazem.';

-- Quem entra na lista é membro ativo e profissional de saúde. security definer porque lê
-- vínculos; só olha para quem pode gravar a linha (services_edit), senão a RLS recusa.
create or replace function app.service_professionals_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.user_id is not distinct from old.user_id then
    return new;
  end if;
  -- Regravar quem já está na lista (save_service faz upsert): quem saiu da clínica não trava a
  -- edição do serviço. Entrar de novo é que exige o vínculo ativo.
  if tg_op = 'INSERT' and exists (select 1 from public.service_professionals sp
                                   where sp.service_id = new.service_id
                                     and sp.user_id = new.user_id
                                     and sp.organization_id = new.organization_id) then
    return new;
  end if;
  if not app.is_trusted_db_role()
     and ((new.organization_id in (select app.user_org_ids())) is not true
          or not app.has_permission(new.organization_id, 'clinic_settings.services_edit')) then
    return new;
  end if;
  if not exists (select 1 from public.memberships m
                  where m.organization_id = new.organization_id
                    and m.user_id = new.user_id
                    and m.status = 'active'
                    and m.collaborator_type = 'health_professional') then
    raise exception using errcode = '23514', message = 'not_a_professional';
  end if;
  return new;
end;
$$;

revoke all on function app.service_professionals_guard() from public, anon, authenticated, service_role;

create trigger service_professionals_guard
  before insert or update on public.service_professionals
  for each row execute function app.service_professionals_guard();

create trigger service_professionals_touch
  before update on public.service_professionals
  for each row execute function app.touch_updated_at();

create trigger zz_guard_immutable_keys
  before update on public.service_professionals
  for each row execute function app.guard_immutable_keys(
    'organization_id', 'service_id', 'user_id', 'created_at');

select app.enable_audit('public.service_professionals');

revoke all on table public.service_professionals from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.service_professionals to authenticated;
grant select on table public.service_professionals to service_role;

alter table public.service_professionals enable row level security;

create policy service_professionals_select_member on public.service_professionals
  for select to authenticated
  using (organization_id in (select app.user_org_ids()));
create policy service_professionals_insert_editor on public.service_professionals
  for insert to authenticated
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.services_edit'));
create policy service_professionals_update_editor on public.service_professionals
  for update to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.services_edit'))
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.services_edit'));
create policy service_professionals_delete_editor on public.service_professionals
  for delete to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.services_edit'));

-- ---------------------------------------------------------------------------
-- Valor do pack por profissional
-- ---------------------------------------------------------------------------
create table public.service_pack_prices (
  organization_id uuid not null,
  pack_id uuid not null,
  user_id uuid not null,
  total_cents bigint not null check (total_cents > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (pack_id, user_id),
  foreign key (pack_id, organization_id)
    references public.service_packs (id, organization_id) on delete cascade
);

create index service_pack_prices_org_idx on public.service_pack_prices (organization_id, user_id);

comment on table public.service_pack_prices is
  'Valor (centavos) de um pack pronto quando feito por este profissional da lista do serviço.';

-- O profissional está na lista do serviço do pack e o valor não passa de avulso do profissional x
-- sessões. Security invoker: lê o pack, o serviço e a lista da própria clínica.
create or replace function app.service_pack_prices_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_sessions integer;
  v_cap bigint;
begin
  select p.sessions, coalesce(sp.single_price_cents, s.single_price_cents, 0) * p.sessions
    into v_sessions, v_cap
    from public.service_packs p
    join public.services s on s.id = p.service_id and s.organization_id = p.organization_id
    left join public.service_professionals sp
      on sp.service_id = p.service_id and sp.organization_id = p.organization_id
     and sp.user_id = new.user_id
   where p.id = new.pack_id and p.organization_id = new.organization_id;
  if not found then
    return new;
  end if;
  if not exists (select 1 from public.service_professionals sp
                   join public.service_packs p
                     on p.service_id = sp.service_id and p.organization_id = sp.organization_id
                  where p.id = new.pack_id and sp.organization_id = new.organization_id
                    and sp.user_id = new.user_id) then
    raise exception using errcode = '23514', message = 'professional_not_in_service';
  end if;
  if new.total_cents > v_cap then
    raise exception using errcode = '23514', message = 'pack_above_full_price';
  end if;
  return new;
end;
$$;

revoke all on function app.service_pack_prices_guard() from public, anon, authenticated, service_role;

create trigger service_pack_prices_guard
  before insert or update on public.service_pack_prices
  for each row execute function app.service_pack_prices_guard();

create trigger service_pack_prices_touch
  before update on public.service_pack_prices
  for each row execute function app.touch_updated_at();

create trigger zz_guard_immutable_keys
  before update on public.service_pack_prices
  for each row execute function app.guard_immutable_keys(
    'organization_id', 'pack_id', 'user_id', 'created_at');

select app.enable_audit('public.service_pack_prices');

revoke all on table public.service_pack_prices from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.service_pack_prices to authenticated;
grant select on table public.service_pack_prices to service_role;

alter table public.service_pack_prices enable row level security;

create policy service_pack_prices_select_member on public.service_pack_prices
  for select to authenticated
  using (organization_id in (select app.user_org_ids()));
create policy service_pack_prices_insert_editor on public.service_pack_prices
  for insert to authenticated
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.services_edit'));
create policy service_pack_prices_update_editor on public.service_pack_prices
  for update to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.services_edit'))
  with check (organization_id in (select app.user_org_ids())
              and app.has_permission(organization_id, 'clinic_settings.services_edit'));
create policy service_pack_prices_delete_editor on public.service_pack_prices
  for delete to authenticated
  using (organization_id in (select app.user_org_ids())
         and app.has_permission(organization_id, 'clinic_settings.services_edit'));

-- Quem sai da lista leva junto os valores de pack dele. Como quem apagou (a RLS já deixou).
create or replace function app.service_professionals_after_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  delete from public.service_pack_prices pp
   using public.service_packs p
   where pp.pack_id = p.id and pp.organization_id = old.organization_id
     and p.service_id = old.service_id and p.organization_id = old.organization_id
     and pp.user_id = old.user_id;
  return null;
end;
$$;

revoke all on function app.service_professionals_after_delete() from public, anon, authenticated, service_role;

create trigger service_professionals_after_delete
  after delete on public.service_professionals
  for each row execute function app.service_professionals_after_delete();

-- ---------------------------------------------------------------------------
-- O serviço tem preço próprio para algum profissional? (Então a venda de pacote prende.)
-- ---------------------------------------------------------------------------
create or replace function app.service_priced_per_professional(p_org uuid, p_service_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (p_org in (select app.user_org_ids()) or app.is_trusted_db_role())
     and (exists (select 1 from public.service_professionals sp
                   where sp.organization_id = p_org and sp.service_id = p_service_id
                     and sp.single_price_cents is not null)
          or exists (select 1 from public.service_pack_prices pp
                       join public.service_packs p
                         on p.id = pp.pack_id and p.organization_id = pp.organization_id
                      where pp.organization_id = p_org and p.service_id = p_service_id))
$$;

revoke all on function app.service_priced_per_professional(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function app.service_priced_per_professional(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- save_service com os profissionais. Apagada e recriada (um parâmetro a mais com padrão deixaria
-- as duas versões ambíguas). p_professionals nulo = não mexe. Formato:
-- [{user_id, single_price_cents (nulo = o do serviço), packs: [{sessions, total_cents}]}]; o pack
-- é o ativo do serviço com aquelas sessões ('invalid_professionals' se não houver).
-- ---------------------------------------------------------------------------
drop function public.save_service(uuid, jsonb, jsonb, jsonb, jsonb);

create function public.save_service(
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
  v_discount boolean := coalesce((p_service ->> 'package_discount_enabled')::boolean, false);
  v_tiers jsonb := coalesce(nullif(p_tiers, 'null'::jsonb), '[]'::jsonb);
  v_terms jsonb := coalesce(nullif(p_terms, 'null'::jsonb), '[]'::jsonb);
  v_packs jsonb := nullif(p_packs, 'null'::jsonb);
  v_profs jsonb := nullif(p_professionals, 'null'::jsonb);
begin
  if p_org is null then
    raise exception using errcode = '22023', message = 'organization_required';
  end if;

  if jsonb_array_length(v_tiers) > 0 and not (v_sells_package and v_discount) then
    raise exception using errcode = '23514', message = 'tiers_require_discount';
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
  end if;
  if v_profs is not null then
    if jsonb_typeof(v_profs) <> 'array' or jsonb_array_length(v_profs) > 200
       or exists (select 1 from jsonb_array_elements(v_profs) as e (v)
                   where jsonb_typeof(e.v) <> 'object' or nullif(e.v ->> 'user_id', '') is null
                      or (e.v ? 'packs' and jsonb_typeof(e.v -> 'packs') not in ('array', 'null')))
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
      v_discount,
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
      package_discount_enabled = v_discount,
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

  delete from public.service_package_tiers where service_id = v_id and organization_id = p_org;
  insert into public.service_package_tiers (organization_id, service_id, min_qty, unit_price_cents)
  select p_org, v_id, t.min_qty, t.unit_price_cents
    from jsonb_to_recordset(v_tiers) as t (min_qty integer, unit_price_cents bigint);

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
    -- Os valores de pack se regravam inteiros (depois dos preços avulsos, que são o teto deles).
    delete from public.service_pack_prices pp
     using public.service_packs p
     where pp.pack_id = p.id and pp.organization_id = p_org
       and p.service_id = v_id and p.organization_id = p_org;
    delete from public.service_professionals sp
     where sp.service_id = v_id and sp.organization_id = p_org
       and sp.user_id not in (select x.user_id from jsonb_to_recordset(v_profs) as x (user_id uuid));
    insert into public.service_professionals (organization_id, service_id, user_id, single_price_cents)
    select p_org, v_id, x.user_id, x.single_price_cents
      from jsonb_to_recordset(v_profs) as x (user_id uuid, single_price_cents bigint)
    on conflict (service_id, user_id) do update
      set single_price_cents = excluded.single_price_cents;

    if exists (
      select 1
        from jsonb_to_recordset(v_profs) as x (user_id uuid, packs jsonb)
       cross join jsonb_to_recordset(coalesce(nullif(x.packs, 'null'::jsonb), '[]'::jsonb))
               as k (sessions integer, total_cents bigint)
       where not exists (select 1 from public.service_packs p
                          where p.service_id = v_id and p.organization_id = p_org
                            and p.active and p.sessions = k.sessions)) then
      raise exception using errcode = '22023', message = 'invalid_professionals';
    end if;
    insert into public.service_pack_prices (organization_id, pack_id, user_id, total_cents)
    select p_org, p.id, x.user_id, k.total_cents
      from jsonb_to_recordset(v_profs) as x (user_id uuid, packs jsonb)
     cross join jsonb_to_recordset(coalesce(nullif(x.packs, 'null'::jsonb), '[]'::jsonb))
             as k (sessions integer, total_cents bigint)
      join public.service_packs p
        on p.service_id = v_id and p.organization_id = p_org and p.active and p.sessions = k.sessions;
  end if;

  return v_id;
end;
$$;

revoke all on function public.save_service(uuid, jsonb, jsonb, jsonb, jsonb, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.save_service(uuid, jsonb, jsonb, jsonb, jsonb, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Venda: profissional e versão
-- ---------------------------------------------------------------------------
alter table public.sales add column professional_user_id uuid;
alter table public.sales add column updated_at timestamptz not null default now();

comment on column public.sales.professional_user_id is
  'Profissional a que o pacote está preso (serviço com preço por profissional). Vazio = não prende.';

create trigger sales_touch
  before update on public.sales
  for each row execute function app.touch_updated_at();

-- Senha da troca de profissional (como app.role_seed_tokens): só public.change_sale_professional
-- grava aqui, na própria transação; o gatilho de update da venda deixa então mudar valor e
-- profissional daquela venda. A sessão do app não lê nem grava esta tabela.
create table app.sale_adjust_tokens (
  sale_id uuid not null,
  txid bigint not null,
  primary key (sale_id, txid)
);
revoke all on table app.sale_adjust_tokens from public, anon, authenticated, service_role;
-- Sem política: ninguém da sessão lê ou grava; as funções do dono passam por cima.
alter table app.sale_adjust_tokens enable row level security;

-- Pacote de serviço com preço por profissional: exige o profissional, da lista, ativo, e o valor
-- cheio dele. Sem preço por profissional (ou plano) o campo fica vazio. security definer porque
-- lê vínculos; só olha para quem pode criar a venda, senão a RLS recusa.
create or replace function app.sales_check_professional()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_single bigint;
  v_listed boolean;
begin
  if new.kind <> 'package'
     or not app.service_priced_per_professional(new.organization_id, new.service_id) then
    new.professional_user_id := null;
    return new;
  end if;
  if not app.is_trusted_db_role()
     and ((new.organization_id in (select app.user_org_ids())) is not true
          or not app.has_permission(new.organization_id, 'sales.create')) then
    return new;
  end if;
  if new.professional_user_id is null then
    raise exception using errcode = '23514', message = 'sale_professional_required';
  end if;

  select true, coalesce(sp.single_price_cents, s.single_price_cents, 0)
    into v_listed, v_single
    from public.services s
    left join public.service_professionals sp
      on sp.service_id = s.id and sp.organization_id = s.organization_id
     and sp.user_id = new.professional_user_id
   where s.id = new.service_id and s.organization_id = new.organization_id
     and sp.user_id is not null;
  if v_listed is not true then
    raise exception using errcode = '23514', message = 'professional_not_in_service';
  end if;
  if not exists (select 1 from public.memberships m
                  where m.organization_id = new.organization_id
                    and m.user_id = new.professional_user_id
                    and m.status = 'active'
                    and m.collaborator_type = 'health_professional') then
    raise exception using errcode = '23514', message = 'not_a_professional';
  end if;
  if new.full_price_cents <> v_single * new.quantity then
    raise exception using errcode = '23514', message = 'price_mismatch';
  end if;
  return new;
end;
$$;

revoke all on function app.sales_check_professional() from public, anon, authenticated, service_role;

create trigger sales_check_professional
  before insert on public.sales
  for each row execute function app.sales_check_professional();

-- O de sempre (1.19/1.10c), mais: o profissional também não muda por update direto; valor e
-- profissional só mudam pela troca (senha em app.sale_adjust_tokens, na mesma transação).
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
    if (new.patient_id, new.service_id, new.kind, new.quantity, new.plan_months,
        new.period_start, new.period_end, new.discount_cents, new.payment_mode,
        new.payment_method, new.service_pack_id)
       is distinct from
       (old.patient_id, old.service_id, old.kind, old.quantity, old.plan_months,
        old.period_start, old.period_end, old.discount_cents, old.payment_mode,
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

-- register_sale passa o profissional (mesma assinatura; só a lista de colunas cresce).
create or replace function public.register_sale(
  p_org uuid, p_sale jsonb, p_installments jsonb, p_appointments jsonb,
  p_link_appointment_id uuid default null, p_link_seen_updated_at timestamptz default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_inst jsonb := coalesce(nullif(p_installments, 'null'::jsonb), '[]'::jsonb);
  v_appts jsonb := coalesce(nullif(p_appointments, 'null'::jsonb), '[]'::jsonb);
  v_request uuid;
  v_sale_id uuid;
  v_mode text;
  v_sale public.sales;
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
    select s.* into v_sale from public.sales s where s.id = v_sale_id and s.organization_id = p_org;
    insert into public.appointments (
      organization_id, patient_id, service_id, room_id, professional_user_id, starts_at,
      duration_min, charge_kind, sale_id, sales_owner_user_id)
    select p_org, v_sale.patient_id, v_sale.service_id, a.room_id, a.professional_user_id,
           a.starts_at, sv.duration_min, v_sale.kind, v_sale.id, v_sale.sales_owner_user_id
      from jsonb_to_recordset(v_appts) as a (
        room_id uuid, professional_user_id uuid, starts_at timestamptz)
      join public.services sv
        on sv.id = v_sale.service_id and sv.organization_id = p_org;
  end if;

  return v_sale_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Atendimento: só quem faz o serviço; sessão de pacote preso, só com o profissional da venda.
-- security definer porque quem agenda nem sempre lê vendas; só olha para quem pode gravar a
-- linha (mesma conferência dos outros gatilhos da agenda).
-- ---------------------------------------------------------------------------
create or replace function app.check_appointment_service_professional()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bound uuid;
begin
  if tg_op = 'UPDATE'
     and new.professional_user_id is not distinct from old.professional_user_id
     and new.service_id is not distinct from old.service_id
     and new.sale_id is not distinct from old.sale_id then
    return new;
  end if;
  if not app.appointment_write_covered(tg_op, old, new) then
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

  if new.sale_id is not null then
    select s.professional_user_id into v_bound
      from public.sales s
     where s.id = new.sale_id and s.organization_id = new.organization_id;
    -- Mesmo critério da troca: sem preço por profissional, o pacote deixa de prender.
    if v_bound is not null and v_bound <> new.professional_user_id
       and app.service_priced_per_professional(new.organization_id, new.service_id) then
      raise exception using errcode = '23514', message = 'sale_bound_professional';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function app.check_appointment_service_professional() from public, anon, authenticated, service_role;

create trigger appointments_service_professional
  before insert or update on public.appointments
  for each row execute function app.check_appointment_service_professional();

-- ---------------------------------------------------------------------------
-- Histórico de ajustes da venda (só acréscimo). Grava só a função da troca (e a 1.29); a sessão
-- só lê, com sales.view. Autor, origem e instante vêm do banco.
-- ---------------------------------------------------------------------------
create table public.sale_adjustments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  sale_id uuid not null,
  kind text not null check (kind in ('professional', 'price', 'quantity', 'unit_price')),
  before jsonb not null,
  after jsonb not null,
  reason text not null check (char_length(btrim(reason)) between 5 and 200),
  actor_user_id uuid,
  origin text not null check (app.is_audit_origin(origin)),
  created_at timestamptz not null default now(),
  foreign key (sale_id, organization_id)
    references public.sales (id, organization_id) on delete cascade
);

create index sale_adjustments_org_sale_idx on public.sale_adjustments (organization_id, sale_id, created_at);

comment on table public.sale_adjustments is
  'Ajustes de uma venda (profissional, preço, quantidade): antes, depois, justificativa e autor. Só acréscimo.';

create or replace function app.sale_adjustments_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_actor record;
begin
  select * into v_actor from app.write_actor();
  new.actor_user_id := coalesce(auth.uid(), v_actor.confirmed_by);
  new.origin := coalesce(v_actor.origin, 'ui');
  new.created_at := now();
  new.reason := btrim(new.reason);
  return new;
end;
$$;

revoke all on function app.sale_adjustments_before_insert() from public, anon, authenticated, service_role;

create or replace function app.sale_adjustments_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = '23514', message = 'append_only';
end;
$$;

revoke all on function app.sale_adjustments_append_only() from public, anon, authenticated, service_role;

create trigger sale_adjustments_before_insert
  before insert on public.sale_adjustments
  for each row execute function app.sale_adjustments_before_insert();

create trigger sale_adjustments_append_only
  before update on public.sale_adjustments
  for each row execute function app.sale_adjustments_append_only();

create trigger zz_guard_immutable_keys
  before update on public.sale_adjustments
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'sale_id', 'actor_user_id', 'created_at');

select app.enable_audit('public.sale_adjustments');

revoke all on table public.sale_adjustments from public, anon, authenticated, service_role;
grant select on table public.sale_adjustments to authenticated, service_role;

alter table public.sale_adjustments enable row level security;

create policy sale_adjustments_select_viewer on public.sale_adjustments
  for select to authenticated
  using (organization_id in (select app.orgs_with_permission('sales.view')));

-- ---------------------------------------------------------------------------
-- O que falta pagar passa a somar p_new_total - recebido. A diferença é repartida igualmente
-- entre os pendentes da venda (o último leva o resto do arredondamento); sem pendente, vira um
-- lançamento novo "Ajuste da venda" vencendo hoje. Só para funções do banco (security definer
-- que já conferiram a permissão); a venda tem de estar travada por quem chama.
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
    insert into public.finance_entries (
      organization_id, kind, description, amount_cents, due_date, category_id, planned_method,
      patient_id, sale_id)
    select p_org, 'income',
           left(coalesce(v_name, ''), 100) || ' · ajuste da venda',
           v_diff, (now() at time zone o.timezone)::date, v_category,
           case when app.is_org_payment_method(p_org, v_sale.payment_method)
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
-- Troca o profissional de um pacote preso. Exige sales.change_professional e, para mudar o valor,
-- sales.finance_view. Venda ativa e na versão que a tela viu; o novo profissional faz o serviço.
-- O novo total vale só para o que falta pagar (nunca abaixo do recebido). Na venda "por
-- atendimento" o que muda é o valor de cada sessão ainda não paga: (total - pago) / sessões não
-- pagas, aplicado também aos pendentes já lançados. Os atendimentos futuros ainda Agendados da
-- venda passam para o novo profissional como quem chama (a agenda cobra agenda.edit). Tudo numa
-- transação, com uma linha em public.sale_adjustments. Devolve o id do ajuste.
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
     where e.organization_id = p_org and e.sale_id = p_sale_id and e.status = 'paid';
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
         full_price_cents = v_total + s.discount_cents,
         unit_price_cents = v_unit
   where s.id = p_sale_id and s.organization_id = p_org;

  if v_sale.payment_mode = 'per_session' then
    if v_unit > 0 then
      update public.finance_entries e
         set amount_cents = v_unit
       where e.organization_id = p_org and e.sale_id = p_sale_id and e.status = 'pending'
         and e.amount_cents <> v_unit;
    else
      delete from public.finance_entries e
       where e.organization_id = p_org and e.sale_id = p_sale_id and e.status = 'pending';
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

-- ---------------------------------------------------------------------------
-- O Agendar sabe a que profissional o pacote está preso (para fixá-lo na tela). Mesma função da
-- 1.15; só a última coluna é nova (apagada e recriada: muda o tipo devolvido).
-- ---------------------------------------------------------------------------
drop function public.charge_options(uuid, uuid, uuid, date);

create function public.charge_options(
  p_org uuid, p_patient_id uuid, p_service_id uuid, p_day date
)
returns table (
  sale_id uuid, kind text, quantity integer, remaining integer, unscheduled integer,
  valid_until date, period_end date, sold_on date, sales_owner_user_id uuid,
  professional_user_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'agenda.create') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  return query
    select s.id, s.kind, s.quantity,
           greatest(s.quantity - c.consumed, 0),
           greatest(s.quantity - c.consumed - c.scheduled, 0),
           s.valid_until, s.period_end, s.sold_on, s.sales_owner_user_id,
           case when app.service_priced_per_professional(p_org, s.service_id)
                then s.professional_user_id end
      from public.sales s
     cross join lateral (
       select (count(*) filter (where a.status in ('done', 'no_show')))::integer as consumed,
              (count(*) filter (where a.status = 'scheduled'))::integer as scheduled
         from public.appointments a
        where a.organization_id = p_org and a.sale_id = s.id) c
     where s.organization_id = p_org
       and s.patient_id = p_patient_id
       and s.service_id = p_service_id
       and s.cancelled_at is null
       and s.quantity - c.consumed - c.scheduled > 0
       and (s.kind <> 'package' or s.valid_until is null or p_day <= s.valid_until)
       and (s.kind <> 'plan' or p_day between s.period_start and s.period_end)
     order by s.sold_on, s.id;
end;
$$;

revoke all on function public.charge_options(uuid, uuid, uuid, date)
  from public, anon, authenticated, service_role;
grant execute on function public.charge_options(uuid, uuid, uuid, date) to authenticated;
