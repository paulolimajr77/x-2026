-- Perfil de acesso com "Para quem é" (tarefa 1.7b): cada perfil diz que tipo de colaborador pode
-- recebê-lo, e o banco recusa o vínculo incompatível.
--
--  - roles.audience: administrative | health_professional | both. O protegido é sempre 'both'.
--  - O vínculo (convite, edição, primeiro administrador) é conferido por gatilho em memberships,
--    para todos os papéis. Mudar o público de um perfil também é conferido por gatilho em roles,
--    então vale no save_role e na escrita direta pela API.
--  - Corrida entre convidar e mudar o público: o gatilho do vínculo trava a linha do perfil
--    (for share), que conflita com a escrita do perfil. Um espera o outro e confere de novo.
--  - save_role ganha p_audience (a assinatura antiga sai) e role_summaries devolve audience.
--  - Retroativo: só o "Profissional" semeado vira 'health_professional', e apenas se nenhum
--    vínculo administrativo o usa. Todo o resto fica 'both'.
--
-- Códigos de erro novos: P0L31 role_audience_mismatch · P0L32 role_audience_in_use
-- (DETAIL = quantas pessoas) · P0L07 role_protected (público do perfil protegido).

alter table public.roles
  add column audience text not null default 'both'
    constraint roles_audience_check
      check (audience in ('administrative', 'health_professional', 'both')),
  add constraint roles_protected_audience_check
    check (not is_protected or audience = 'both');

comment on column public.roles.audience is
  'Para quem é o perfil: administrative, health_professional ou both.';

create function app.role_fits(p_audience text, p_collaborator_type text)
returns boolean
language sql
immutable
set search_path = ''
as $$ select p_audience = 'both' or p_audience = p_collaborator_type $$;

revoke all on function app.role_fits(text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Retroativo (antes dos gatilhos). O "Profissional" é achado pelo nome, como na semeadura.
-- ---------------------------------------------------------------------------
create function app.backfill_role_audience(p_org uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_role uuid;
begin
  select r.id into v_role
    from public.roles r
   where r.organization_id = p_org and r.name = 'Profissional' and not r.is_protected;
  if not found then
    return;
  end if;
  if exists (select 1 from public.memberships m
              where m.organization_id = p_org and m.role_id = v_role
                and m.collaborator_type = 'administrative') then
    raise notice 'clínica %: o perfil "Profissional" tem vínculo administrativo e ficou "both"', p_org;
    return;
  end if;
  update public.roles r set audience = 'health_professional'
   where r.id = v_role and r.organization_id = p_org;
end;
$$;

revoke all on function app.backfill_role_audience(uuid) from public, anon, authenticated, service_role;

select app.backfill_role_audience(id) from public.organizations;

-- ---------------------------------------------------------------------------
-- Gatilhos
-- ---------------------------------------------------------------------------
create function app.check_membership_role_audience()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_audience text;
begin
  if new.role_id is null then
    return new;
  end if;
  -- Perfil de outra clínica não é achado aqui: a chave estrangeira composta o recusa.
  select r.audience into v_audience
    from public.roles r
   where r.id = new.role_id and r.organization_id = new.organization_id
     for share;
  if found and not app.role_fits(v_audience, new.collaborator_type) then
    raise exception using errcode = 'P0L31', message = 'role_audience_mismatch';
  end if;
  return new;
end;
$$;

revoke all on function app.check_membership_role_audience()
  from public, anon, authenticated, service_role;

create trigger memberships_check_role_audience
  before insert or update of role_id, collaborator_type on public.memberships
  for each row execute function app.check_membership_role_audience();

-- Conta os vínculos em qualquer situação (o inativo pode ser reativado sem passar pelo gatilho
-- acima). O protegido fica por conta de zz_guard_roles.
create function app.check_role_audience_in_use()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if new.audience is not distinct from old.audience or old.is_protected then
    return new;
  end if;
  select count(*)::integer into v_count
    from public.memberships m
   where m.organization_id = old.organization_id and m.role_id = old.id
     and not app.role_fits(new.audience, m.collaborator_type);
  if v_count > 0 then
    raise exception using errcode = 'P0L32', message = 'role_audience_in_use',
      detail = v_count::text;
  end if;
  return new;
end;
$$;

revoke all on function app.check_role_audience_in_use()
  from public, anon, authenticated, service_role;

create trigger roles_check_audience_in_use
  before update of audience on public.roles
  for each row execute function app.check_role_audience_in_use();

-- ---------------------------------------------------------------------------
-- Semeadura: o "Profissional" nasce para profissional de saúde. Igual à da 0.5 no resto.
-- ---------------------------------------------------------------------------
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
        ('agenda.edit', 'own', null),
        ('agenda.delete', 'own', null),
        ('agenda.change_status', 'own', 'free'),
        ('agenda.blocks_create', 'own', null),
        ('agenda.blocks_edit', 'own', null),
        ('agenda.blocks_delete', 'own', null),
        ('patients.view', null, null),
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
        ('sales.create', null, null),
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
-- save_role com o público (continua security invoker, como na 1.7)
-- ---------------------------------------------------------------------------
drop function public.save_role(uuid, uuid, text, text, jsonb);

create function public.save_role(
  p_org uuid, p_role_id uuid, p_name text, p_description text, p_grants jsonb, p_audience text
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_description text := nullif(btrim(coalesce(p_description, '')), '');
  v_id uuid := p_role_id;
  v_protected boolean;
begin
  if p_org is null or not app.is_clinic_admin(p_org) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  if length(v_name) not between 1 and 80
     or (v_description is not null and length(v_description) > 280)
     or p_audience is null
     or p_audience not in ('administrative', 'health_professional', 'both') then
    raise exception using errcode = '22023', message = 'invalid_value';
  end if;

  -- Lista de objetos, cada um com uma chave do catálogo, sem repetir.
  if p_grants is null or jsonb_typeof(p_grants) <> 'array' then
    raise exception using errcode = '22023', message = 'invalid_grants';
  end if;
  if exists (
       select 1 from jsonb_array_elements(p_grants) g
        where jsonb_typeof(g) <> 'object'
           or not exists (select 1 from public.permission_catalog c where c.key = g ->> 'key'))
     or (select count(*) <> count(distinct g ->> 'key') from jsonb_array_elements(p_grants) g) then
    raise exception using errcode = '22023', message = 'invalid_grants';
  end if;

  if p_role_id is not null then
    -- Trava o perfil: dois salvamentos do mesmo perfil não se misturam.
    select r.is_protected into v_protected
      from public.roles r
     where r.id = p_role_id and r.organization_id = p_org
       for update;
    if not found then
      raise exception using errcode = '22023', message = 'role_not_found';
    end if;
    if v_protected then
      raise exception using errcode = 'P0L07',
        message = case when p_audience = 'both' then 'protected_role' else 'role_protected' end;
    end if;
  end if;

  begin
    if p_role_id is null then
      insert into public.roles (organization_id, name, description, audience)
      values (p_org, v_name, v_description, p_audience)
      returning id into v_id;
    else
      update public.roles r
         set name = v_name, description = v_description, audience = p_audience
       where r.id = p_role_id and r.organization_id = p_org
         and (r.name, r.description, r.audience)
             is distinct from (v_name, v_description, p_audience);
    end if;
  exception when unique_violation then
    raise exception using errcode = '23505', message = 'role_name_taken';
  end;

  -- 1. Sai o que não está mais na lista (dependentes e dependências no mesmo comando).
  delete from public.role_permissions rp
   where rp.role_id = v_id and rp.organization_id = p_org
     and not exists (select 1 from jsonb_array_elements(p_grants) g
                      where g ->> 'key' = rp.permission_key);

  -- 2. Muda só o que mudou de alcance ou nível.
  update public.role_permissions rp
     set scope = n.scope, level = n.level
    from (select g ->> 'key' as key, g ->> 'scope' as scope, g ->> 'level' as level
            from jsonb_array_elements(p_grants) g) n
   where rp.role_id = v_id and rp.organization_id = p_org and rp.permission_key = n.key
     and (rp.scope, rp.level) is distinct from (n.scope, n.level);

  -- 3. Entra o novo, na ordem do catálogo (dependências antes).
  insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
  select v_id, p_org, c.key, g ->> 'scope', g ->> 'level'
    from jsonb_array_elements(p_grants) g
    join public.permission_catalog c on c.key = g ->> 'key'
   where not exists (select 1 from public.role_permissions rp
                      where rp.role_id = v_id and rp.permission_key = c.key)
   order by c.sort;

  return v_id;
end;
$$;

revoke all on function public.save_role(uuid, uuid, text, text, jsonb, text)
  from public, anon, authenticated, service_role;
grant execute on function public.save_role(uuid, uuid, text, text, jsonb, text) to authenticated;

-- ---------------------------------------------------------------------------
-- role_summaries devolve o público (o tipo de retorno muda: drop + create)
-- ---------------------------------------------------------------------------
drop function public.role_summaries(uuid);

create function public.role_summaries(p_org uuid)
returns table (
  role_id uuid, name text, description text, is_protected boolean,
  members integer, areas_granted integer, audience text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.team_require_admin(p_org);
  return query
    select r.id, r.name, r.description, r.is_protected,
           (select count(*)::integer from public.memberships m
             where m.organization_id = p_org and m.role_id = r.id
               and m.status in ('active', 'invited')),
           case when r.is_protected
                then (select count(distinct c.area)::integer from public.permission_catalog c)
                else (select count(distinct c.area)::integer
                        from public.role_permissions rp
                        join public.permission_catalog c on c.key = rp.permission_key
                       where rp.role_id = r.id and rp.organization_id = p_org)
           end,
           r.audience
      from public.roles r
     where r.organization_id = p_org
     order by r.is_protected desc, r.name, r.id;
end;
$$;

revoke all on function public.role_summaries(uuid) from public, anon, authenticated, service_role;
grant execute on function public.role_summaries(uuid) to authenticated;
