-- Equipe e perfis só com o Administrador(a) (tarefa 1.6-fix2). Origem: um perfil "Recepção"
-- com ver e gerenciar equipe e ver perfis abria a própria ficha, mudava o próprio tipo de
-- colaborador e mexia na equipe toda.
--
--  - Decisão do dono (04/12/2026): convidar, reenviar, cancelar convite, editar membro, ativar e
--    inativar, e ver os perfis de acesso (lista, resumo, editor, matriz) são só do
--    Administrador(a) da clínica (app.is_clinic_admin), como já é editar perfis (1.7). As chaves
--    clinic_settings.team_manage e roles_view ficam no catálogo e nas linhas de role_permissions
--    (nada se apaga), sem efeito. Ver a lista da equipe continua com clinic_settings.team_view.
--  - role_permissions: a leitura pela API passa a ser só do Administrador(a) e das linhas do
--    PRÓPRIO perfil de quem lê. my_permissions, has_permission, permission_scope/level e as
--    funções de equipe são security definer e não dependem desta política. roles continua
--    legível pelos membros (o nome do perfil aparece na equipe e no menu).
--  - Ninguém altera o próprio acesso: team_update_member recusa trocar o próprio perfil
--    (cannot_edit_own_access, 42501) e o próprio tipo de colaborador, exceto o Administrador(a)
--    (dono-médico precisa se marcar como profissional de saúde para aparecer na agenda).
--    O cargo continua editável; inativar a si mesmo continua recusado em team_set_status.
--  - Funções recriadas (create or replace, mesmos revoke/grant): team_check_invite,
--    team_add_invited, team_invite_target, team_touch_invite, team_cancel_invite,
--    team_update_member, team_set_status, team_set_professional_info, role_summaries.
--    A plataforma (criação de clínica e do primeiro administrador) roda como dono/service_role
--    e não passa por nenhuma delas.

-- ---------------------------------------------------------------------------
-- Auxiliares
-- ---------------------------------------------------------------------------
create or replace function app.team_require_admin(p_org uuid)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_org is null or not app.is_clinic_admin(p_org) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
end;
$$;

revoke all on function app.team_require_admin(uuid) from public, anon, authenticated, service_role;

-- O perfil informado é o do vínculo ATIVO de quem chama, na clínica pedida. Security definer:
-- a política de role_permissions não depende do que quem chama consegue ler em memberships.
create or replace function app.is_own_role(p_org uuid, p_role uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
     where m.user_id = auth.uid()
       and m.organization_id = p_org
       and m.role_id = p_role
       and m.status = 'active'
  )
$$;

revoke all on function app.is_own_role(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function app.is_own_role(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Leitura de role_permissions: Administrador(a) da clínica ou o próprio perfil
-- ---------------------------------------------------------------------------
drop policy role_permissions_select_member on public.role_permissions;

create policy role_permissions_select_admin_or_own
  on public.role_permissions for select to authenticated
  using (app.is_clinic_admin(organization_id)
         or app.is_own_role(organization_id, role_id));

-- ---------------------------------------------------------------------------
-- Funções de equipe: só o Administrador(a)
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
  v_confirmed timestamptz;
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

  select u.id, u.email_confirmed_at into v_user, v_confirmed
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

  return case when v_user is not null and v_confirmed is not null then 'existing_user' else 'new_user' end;
end;
$$;

create or replace function public.team_add_invited(
  p_org uuid, p_email text, p_role_id uuid, p_collaborator_type text,
  p_job_title text, p_message text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_title text := nullif(btrim(coalesce(p_job_title, '')), '');
  v_message text := nullif(btrim(coalesce(p_message, '')), '');
  v_problem text;
  v_user uuid;
  v_id uuid;
  v_max integer;
begin
  perform app.team_require_admin(p_org);
  if not app.team_rate_ok(p_org::text, 'team_add_org', 30) then
    raise exception using errcode = 'P0L22', message = 'rate_limited';
  end if;
  if p_collaborator_type is null or p_collaborator_type not in ('administrative', 'health_professional') then
    raise exception using errcode = '22023', message = 'invalid_value';
  end if;
  if (v_title is not null and char_length(v_title) > 60)
     or (v_message is not null and char_length(v_message) > 280) then
    raise exception using errcode = '22023', message = 'invalid_value';
  end if;
  v_problem := app.team_role_problem(p_org, p_role_id);
  if v_problem is not null then
    raise exception using errcode = '22023', message = v_problem;
  end if;

  -- Vaga primeiro, com a clínica travada: a resposta não depende de o e-mail ter conta.
  select o.max_users into v_max from public.organizations o where o.id = p_org for no key update;
  if (select count(*) from public.memberships m
       where m.organization_id = p_org and m.status in ('active', 'invited')) >= v_max then
    raise exception using errcode = 'P0L20', message = 'user_limit_reached';
  end if;

  -- O uuid nunca vem do cliente: resolve pelo e-mail, dentro da função.
  select u.id into v_user from auth.users u
   where lower(u.email) = lower(btrim(coalesce(p_email, ''))) and u.deleted_at is null
   order by u.created_at limit 1;
  if v_user is null then
    return null; -- sem erro: a contagem do limite precisa ficar gravada
  end if;

  begin
    insert into public.memberships
      (organization_id, user_id, role_id, collaborator_type, job_title, status,
       invited_at, invited_by, invite_message)
    values
      (p_org, v_user, p_role_id, p_collaborator_type, v_title, 'invited',
       now(), auth.uid(), v_message)
    returning id into v_id;
  exception when unique_violation then
    raise exception using errcode = '23505', message = 'already_member';
  end;
  return v_id;
end;
$$;

create or replace function public.team_invite_target(p_org uuid, p_membership_id uuid)
returns table (user_id uuid, email text, kind text, message text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.team_require_admin(p_org);
  return query
    select m.user_id, u.email::text,
           case when u.email_confirmed_at is null then 'new_user' else 'existing_user' end,
           m.invite_message
      from public.memberships m
      join auth.users u on u.id = m.user_id
     where m.id = p_membership_id and m.organization_id = p_org and m.status = 'invited';
  if not found then
    raise exception using errcode = '22023', message = 'not_invited';
  end if;
end;
$$;

create or replace function public.team_touch_invite(p_org uuid, p_membership_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.team_require_admin(p_org);
  update public.memberships m set invited_at = now()
   where m.id = p_membership_id and m.organization_id = p_org and m.status = 'invited';
  if not found then
    raise exception using errcode = '22023', message = 'not_invited';
  end if;
end;
$$;

create or replace function public.team_cancel_invite(p_org uuid, p_membership_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role uuid;
  v_problem text;
begin
  perform app.team_require_admin(p_org);
  select m.role_id into v_role from public.memberships m
   where m.id = p_membership_id and m.organization_id = p_org and m.status = 'invited';
  if not found then
    raise exception using errcode = '22023', message = 'not_invited';
  end if;
  if v_role is not null then
    v_problem := app.team_role_problem(p_org, v_role);
    if v_problem is not null then
      raise exception using errcode = '22023', message = v_problem;
    end if;
  end if;
  delete from public.memberships m
   where m.id = p_membership_id and m.organization_id = p_org and m.status = 'invited';
end;
$$;

create or replace function public.team_set_status(p_org uuid, p_membership_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_status text;
  v_role uuid;
  v_problem text;
begin
  perform app.team_require_admin(p_org);
  if p_status is null or p_status not in ('active', 'inactive') then
    raise exception using errcode = '22023', message = 'invalid_value';
  end if;
  select m.user_id, m.status, m.role_id into v_user, v_status, v_role
    from public.memberships m where m.id = p_membership_id and m.organization_id = p_org;
  if not found then
    raise exception using errcode = '22023', message = 'not_found';
  end if;
  if v_status = 'invited' then
    raise exception using errcode = '22023', message = 'invalid_value'; -- convite se cancela
  end if;
  if p_status = 'inactive' and v_user = auth.uid() then
    raise exception using errcode = '22023', message = 'cannot_deactivate_self';
  end if;
  if v_role is not null then
    v_problem := app.team_role_problem(p_org, v_role);
    if v_problem is not null then
      raise exception using errcode = '22023', message = v_problem;
    end if;
  end if;

  update public.memberships m
     set status = p_status,
         deactivated_at = case when p_status = 'inactive' then now() else null end
   where m.id = p_membership_id and m.organization_id = p_org;
end;
$$;

create or replace function public.team_set_professional_info(
  p_org uuid, p_membership_id uuid, p_council text, p_council_number text,
  p_specialty text, p_agenda_color text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_council text := nullif(btrim(coalesce(p_council, '')), '');
  v_number text := nullif(btrim(coalesce(p_council_number, '')), '');
  v_specialty text := nullif(btrim(coalesce(p_specialty, '')), '');
  v_role uuid;
  v_problem text;
begin
  perform app.team_require_admin(p_org);
  if coalesce(char_length(v_council), 0) > 40
     or coalesce(char_length(v_number), 0) > 30
     or coalesce(char_length(v_specialty), 0) > 60
     or (p_agenda_color is not null and not p_agenda_color = any (app.agenda_color_keys())) then
    raise exception using errcode = '22023', message = 'invalid_value';
  end if;
  select m.role_id into v_role
    from public.memberships m where m.id = p_membership_id and m.organization_id = p_org;
  if not found then
    raise exception using errcode = '22023', message = 'not_found';
  end if;
  if v_role is not null then
    v_problem := app.team_role_problem(p_org, v_role);
    if v_problem is not null then
      raise exception using errcode = '22023', message = v_problem;
    end if;
  end if;
  update public.memberships m
     set council = v_council,
         council_number = v_number,
         specialty = v_specialty,
         agenda_color = coalesce(p_agenda_color, m.agenda_color)
   where m.id = p_membership_id and m.organization_id = p_org;
end;
$$;

create or replace function public.team_update_member(
  p_org uuid, p_membership_id uuid, p_role_id uuid, p_collaborator_type text, p_job_title text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_title text := nullif(btrim(coalesce(p_job_title, '')), '');
  v_current uuid;
  v_user uuid;
  v_type text;
  v_problem text;
begin
  perform app.team_require_admin(p_org);
  if p_collaborator_type is null or p_collaborator_type not in ('administrative', 'health_professional')
     or (v_title is not null and char_length(v_title) > 60) then
    raise exception using errcode = '22023', message = 'invalid_value';
  end if;
  select m.role_id, m.user_id, m.collaborator_type into v_current, v_user, v_type
    from public.memberships m where m.id = p_membership_id and m.organization_id = p_org;
  if not found then
    raise exception using errcode = '22023', message = 'not_found';
  end if;

  -- Ninguém altera o próprio acesso: nem o perfil, nem o tipo de colaborador (o Administrador(a)
  -- pode mudar o próprio tipo; o cargo é livre).
  if v_user = auth.uid() then
    if v_current is distinct from p_role_id
       or (v_type is distinct from p_collaborator_type and not app.is_clinic_admin(p_org)) then
      raise exception using errcode = '42501', message = 'cannot_edit_own_access';
    end if;
  end if;

  -- Quem edita alguém precisa poder entregar o perfil ATUAL dele (mesmo sem trocá-lo) e o novo.
  v_problem := case when v_current is null then null else app.team_role_problem(p_org, v_current) end;
  if v_problem is null and v_current is distinct from p_role_id then
    v_problem := app.team_role_problem(p_org, p_role_id);
  end if;
  if v_problem is not null then
    raise exception using errcode = '22023', message = v_problem;
  end if;

  update public.memberships m
     set role_id = p_role_id, collaborator_type = p_collaborator_type, job_title = v_title
   where m.id = p_membership_id and m.organization_id = p_org;
end;
$$;

create or replace function public.role_summaries(p_org uuid)
returns table (
  role_id uuid, name text, description text, is_protected boolean,
  members integer, areas_granted integer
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
           end
      from public.roles r
     where r.organization_id = p_org
     order by r.is_protected desc, r.name, r.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privilégios (iguais aos das migrations de origem)
-- ---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.team_check_invite(uuid,text)',
    'public.team_add_invited(uuid,text,uuid,text,text,text)',
    'public.team_invite_target(uuid,uuid)',
    'public.team_touch_invite(uuid,uuid)',
    'public.team_cancel_invite(uuid,uuid)',
    'public.team_update_member(uuid,uuid,uuid,text,text)',
    'public.team_set_status(uuid,uuid,text)',
    'public.team_set_professional_info(uuid,uuid,text,text,text,text)',
    'public.role_summaries(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end
$$;
