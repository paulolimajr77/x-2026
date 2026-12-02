-- Equipe (tarefa 1.6): convite, tipo de colaborador e limite de usuários do plano.
--
--  - organizations.max_users (1 a 500, padrão 2): quantas pessoas ATIVAS + CONVIDADAS a clínica
--    pode ter. Só o administrador da plataforma (aal2) muda, por platform_set_max_users.
--  - memberships ganha invited_at, invited_by, invite_message e deactivated_at.
--  - Gatilho app.guard_membership_limit: o limite é trava NO BANCO. Trava a linha da clínica
--    (for no key update) e conta; dois convites ao mesmo tempo na última vaga: só um passa.
--  - Gatilho app.guard_last_admin: não se inativa nem se troca o perfil do último membro ativo
--    com o perfil protegido.
--  - Funções team_*: security definer; TODAS conferem a permissão NA clínica pedida ANTES de
--    ler qualquer outra tabela. O app nunca escreve em memberships direto (sem grant).
--  - Quem tem team_manage só entrega perfil que ele mesmo teria por inteiro (ninguém dá o que
--    não tem); o perfil protegido (Administrador) só é entregue por quem o tem.
--  - team_check_invite diz 'existing_user' só para quem já TEM senha (e-mail confirmado); conta
--    criada por convite e nunca aceita volta a ser 'new_user' (novo link de convite).

alter table public.organizations
  add column max_users integer not null default 2 check (max_users between 1 and 500);

comment on column public.organizations.max_users is
  'Máximo de pessoas ativas + convidadas da clínica (plano). Muda só por platform_set_max_users.';

alter table public.memberships
  add column invited_at timestamptz,
  add column invited_by uuid references auth.users (id) on delete set null,
  add column invite_message text check (char_length(invite_message) <= 280),
  add column deactivated_at timestamptz;

-- Limites de consulta da equipe (enumeração de e-mails): reaproveitam app.email_requests com
-- tipos próprios. team_check = por e-mail; team_check_org e team_add_org = por clínica.
alter table app.email_requests drop constraint email_requests_kind_check;
alter table app.email_requests add constraint email_requests_kind_check
  check (kind in ('recovery', 'invite', 'magiclink', 'team_check', 'team_check_org', 'team_add_org'));

create or replace function app.team_rate_ok(p_key text, p_kind text, p_limit integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text := encode(sha256(convert_to(p_key, 'utf8')), 'hex');
begin
  perform pg_advisory_xact_lock(hashtextextended(v_hash || ':' || p_kind, 0));
  if (select count(*) from app.email_requests r
       where r.email_sha256 = v_hash and r.kind = p_kind
         and r.requested_at > now() - interval '1 hour') >= p_limit then
    return false;
  end if;
  insert into app.email_requests (email_sha256, kind) values (v_hash, p_kind);
  return true;
end;
$$;

revoke all on function app.team_rate_ok(text, text, integer) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Limite de usuários (BEFORE INSERT/UPDATE em memberships)
-- ---------------------------------------------------------------------------
create or replace function app.guard_membership_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_max integer;
  v_used integer;
begin
  -- Só importa quando a linha PASSA a ocupar vaga (nova, ou vinda de inactive).
  if new.status not in ('active', 'invited') then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status in ('active', 'invited') then
    return new;
  end if;

  -- Trava a clínica: quem chega depois espera e conta de novo já com o que o outro gravou.
  select o.max_users into v_max
    from public.organizations o
   where o.id = new.organization_id
     for no key update;
  if v_max is null then
    return new; -- clínica inexistente: a chave estrangeira recusa
  end if;

  select count(*) into v_used
    from public.memberships m
   where m.organization_id = new.organization_id
     and m.status in ('active', 'invited')
     and m.id <> new.id;
  if v_used >= v_max then
    raise exception using errcode = 'P0L20', message = 'user_limit_reached';
  end if;
  return new;
end;
$$;

revoke all on function app.guard_membership_limit() from public, anon, authenticated, service_role;

create trigger zz_guard_membership_limit
  before insert or update on public.memberships
  for each row execute function app.guard_membership_limit();

-- ---------------------------------------------------------------------------
-- Último administrador (BEFORE UPDATE em memberships)
-- ---------------------------------------------------------------------------
create or replace function app.guard_last_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_was_admin boolean;
  v_still_admin boolean;
begin
  if old.status <> 'active' then
    return new;
  end if;
  select coalesce(r.is_protected, false) into v_was_admin
    from public.roles r where r.id = old.role_id and r.organization_id = old.organization_id;
  if not coalesce(v_was_admin, false) then
    return new;
  end if;
  select coalesce(r.is_protected, false) into v_still_admin
    from public.roles r where r.id = new.role_id and r.organization_id = new.organization_id;
  if new.status = 'active' and coalesce(v_still_admin, false) then
    return new;
  end if;

  -- Trava a clínica: dois administradores se inativando ao mesmo tempo não zeram a equipe.
  perform 1 from public.organizations o where o.id = old.organization_id for no key update;
  if not exists (
    select 1
      from public.memberships m
      join public.roles r on r.id = m.role_id and r.organization_id = m.organization_id
     where m.organization_id = old.organization_id
       and m.status = 'active'
       and r.is_protected
       and m.id <> old.id
  ) then
    raise exception using errcode = 'P0L21', message = 'last_admin';
  end if;
  return new;
end;
$$;

revoke all on function app.guard_last_admin() from public, anon, authenticated, service_role;

create trigger zz_guard_last_admin
  before update on public.memberships
  for each row execute function app.guard_last_admin();

-- ---------------------------------------------------------------------------
-- Auxiliares (esquema app: não expostos pela API)
-- ---------------------------------------------------------------------------
create or replace function app.team_require(p_org uuid, p_key text)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_org is null or not app.has_permission(p_org, p_key) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
end;
$$;

revoke all on function app.team_require(uuid, text) from public, anon, authenticated, service_role;

-- O perfil existe NA clínica e quem entrega o teria por inteiro. Perfil protegido: só de quem
-- também é protegido. Devolve o código de erro ou null.
create or replace function app.team_role_problem(p_org uuid, p_role uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_protected boolean;
begin
  select r.is_protected into v_protected
    from public.roles r where r.id = p_role and r.organization_id = p_org;
  if not found then
    return 'invalid_role';
  end if;
  if v_protected then
    if not exists (
      select 1
        from public.memberships m
        join public.roles r on r.id = m.role_id and r.organization_id = m.organization_id
       where m.user_id = auth.uid() and m.organization_id = p_org
         and m.status = 'active' and r.is_protected
    ) then
      return 'role_exceeds_own';
    end if;
  elsif exists (
    -- Em NENHUMA permissão o perfil alvo pode ser mais largo (escopo) nem mais alto (nível)
    -- do que o do chamador.
    select 1
      from public.role_permissions rp
      join public.permission_catalog c on c.key = rp.permission_key
     where rp.role_id = p_role
       and (not app.has_permission(p_org, rp.permission_key)
            or (rp.scope = 'team' and app.permission_scope(p_org, rp.permission_key) = 'own')
            or (rp.level is not null and c.levels is not null
                and coalesce(array_position(c.levels, rp.level), 0)
                    > coalesce(array_position(c.levels, app.permission_level(p_org, rp.permission_key)), 0)))
  ) then
    return 'role_exceeds_own';
  end if;
  return null;
end;
$$;

revoke all on function app.team_role_problem(uuid, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Leitura
-- ---------------------------------------------------------------------------
create or replace function public.team_list(p_org uuid)
returns table (
  membership_id uuid, user_id uuid, email text, full_name text, job_title text,
  role_id uuid, role_name text, collaborator_type text, status text, invited_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.team_require(p_org, 'clinic_settings.team_view');
  return query
    select m.id, m.user_id, u.email::text,
           nullif(btrim(coalesce(u.raw_user_meta_data ->> 'full_name', '')), ''),
           m.job_title, m.role_id, r.name, m.collaborator_type, m.status, m.invited_at
      from public.memberships m
      join auth.users u on u.id = m.user_id
      left join public.roles r on r.id = m.role_id and r.organization_id = m.organization_id
     where m.organization_id = p_org
     order by (m.status = 'inactive'), (m.status = 'invited'), m.created_at, m.id;
end;
$$;

create or replace function public.team_usage(p_org uuid)
returns table (used integer, max integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.team_require(p_org, 'clinic_settings.team_view');
  return query
    select (select count(*)::integer from public.memberships m
             where m.organization_id = p_org and m.status in ('active', 'invited')),
           o.max_users
      from public.organizations o where o.id = p_org;
end;
$$;

-- ---------------------------------------------------------------------------
-- Convite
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
  perform app.team_require(p_org, 'clinic_settings.team_manage');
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
begin
  perform app.team_require(p_org, 'clinic_settings.team_manage');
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
  -- O uuid nunca vem do cliente: resolve pelo e-mail, dentro da função.
  select u.id into v_user from auth.users u
   where lower(u.email) = lower(btrim(coalesce(p_email, ''))) and u.deleted_at is null
   order by u.created_at limit 1;
  if v_user is null then
    raise exception using errcode = '22023', message = 'user_not_found';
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

-- Dados para REENVIAR o convite de um vínculo ainda 'invited' (o envio do e-mail falhou, ou o
-- link venceu). 'new_user' = conta nunca aceita (link de convite); 'existing_user' = já tem senha.
create or replace function public.team_invite_target(p_org uuid, p_membership_id uuid)
returns table (user_id uuid, email text, kind text, message text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.team_require(p_org, 'clinic_settings.team_manage');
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

-- Anota que o convite foi (re)enviado agora.
create or replace function public.team_touch_invite(p_org uuid, p_membership_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.team_require(p_org, 'clinic_settings.team_manage');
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
  perform app.team_require(p_org, 'clinic_settings.team_manage');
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

-- ---------------------------------------------------------------------------
-- Edição de quem já está na equipe
-- ---------------------------------------------------------------------------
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
  v_problem text;
begin
  perform app.team_require(p_org, 'clinic_settings.team_manage');
  if p_collaborator_type is null or p_collaborator_type not in ('administrative', 'health_professional')
     or (v_title is not null and char_length(v_title) > 60) then
    raise exception using errcode = '22023', message = 'invalid_value';
  end if;
  select m.role_id into v_current
    from public.memberships m where m.id = p_membership_id and m.organization_id = p_org;
  if not found then
    raise exception using errcode = '22023', message = 'not_found';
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
  perform app.team_require(p_org, 'clinic_settings.team_manage');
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

-- ---------------------------------------------------------------------------
-- Plataforma: máximo de usuários da clínica
-- ---------------------------------------------------------------------------
create or replace function public.platform_set_max_users(p_org uuid, p_max integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  if p_max is null or p_max not between 1 and 500 then
    raise exception using errcode = '22023', message = 'invalid_max_users';
  end if;
  perform 1 from public.organizations o where o.id = p_org for no key update;
  if not found then
    raise exception using errcode = '22023', message = 'organization_not_found';
  end if;
  -- Não se baixa o limite abaixo de quem já está na equipe (inativar vem antes).
  if (select count(*) from public.memberships m
       where m.organization_id = p_org and m.status in ('active', 'invited')) > p_max then
    raise exception using errcode = '22023', message = 'below_current_usage';
  end if;
  update public.organizations o set max_users = p_max where o.id = p_org;
end;
$$;

create or replace function public.platform_clinic_usage(p_org uuid)
returns table (used integer, max integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return query
    select (select count(*)::integer from public.memberships m
             where m.organization_id = p_org and m.status in ('active', 'invited')),
           o.max_users
      from public.organizations o where o.id = p_org;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privilégios: só authenticated executa (cada função confere por dentro)
-- ---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.team_list(uuid)',
    'public.team_usage(uuid)',
    'public.team_check_invite(uuid,text)',
    'public.team_add_invited(uuid,text,uuid,text,text,text)',
    'public.team_invite_target(uuid,uuid)',
    'public.team_touch_invite(uuid,uuid)',
    'public.team_cancel_invite(uuid,uuid)',
    'public.team_update_member(uuid,uuid,uuid,text,text)',
    'public.team_set_status(uuid,uuid,text)',
    'public.platform_set_max_users(uuid,integer)',
    'public.platform_clinic_usage(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end
$$;
