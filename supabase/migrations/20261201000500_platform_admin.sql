-- Tarefa 0.10: administração da plataforma (o dono, quem vende o tenant).
--
--  - public.platform_admins: quem administra a plataforma. SEM política de escrita: a
--    concessão é feita só por SQL de quem opera o servidor (postgres), com motivo.
--  - app.is_platform_admin(): está na tabela E a sessão é aal2 (MFA verificado agora).
--  - Funções public.platform_* (security definer, dono postgres): TODAS conferem
--    is_platform_admin() por dentro e devolvem só dado de administração (clínica, módulos,
--    membros por e-mail/perfil/situação). Nenhum dado clínico passa por aqui.
--  - A criação da clínica chama app.seed_default_roles SÓ para a clínica que a MESMA
--    chamada acabou de criar (condição da tarefa 0.5).
--  - Origem 'support' no registro: vem do contexto assinado pelo servidor do app (o banco
--    só aceita a assinatura se sub = auth.uid()); sem ele, vale 'ui'.

create table public.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  granted_by uuid,
  granted_at timestamptz not null default now(),
  reason text not null check (length(btrim(reason)) > 0)
);

comment on table public.platform_admins is
  'Administradores da plataforma. Concessão só por SQL do operador do servidor, com motivo.';

revoke all on table public.platform_admins from public, anon, authenticated, service_role;
grant select on table public.platform_admins to service_role;
alter table public.platform_admins enable row level security;
-- Sem política: authenticated e anon não leem nem escrevem. A pergunta "sou admin?" tem a
-- função public.platform_admin_status().

select app.enable_audit('public.platform_admins');

-- ---------------------------------------------------------------------------
-- Quem é administrador da plataforma (e com MFA)
-- ---------------------------------------------------------------------------
create or replace function app.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    auth.uid() is not null
    and (auth.jwt() ->> 'aal') = 'aal2'
    and exists (select 1 from public.platform_admins pa where pa.user_id = auth.uid()),
    false
  )
$$;

revoke all on function app.is_platform_admin() from public, anon, authenticated, service_role;
grant execute on function app.is_platform_admin() to authenticated, service_role;

-- 'none' (não é administrador), 'needs_mfa' (é, mas a sessão está em aal1) ou 'ok'.
create or replace function public.platform_admin_status()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when auth.uid() is null
                or not exists (select 1 from public.platform_admins pa where pa.user_id = auth.uid())
             then 'none'
           when (auth.jwt() ->> 'aal') = 'aal2' then 'ok'
           else 'needs_mfa'
         end
$$;

revoke all on function public.platform_admin_status() from public, anon, authenticated, service_role;
grant execute on function public.platform_admin_status() to authenticated;

-- Falha comum de todas as funções abaixo.
create or replace function app.require_platform_admin()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not app.is_platform_admin() then
    raise exception using errcode = '42501', message = 'platform_admin_required';
  end if;
end;
$$;

revoke all on function app.require_platform_admin() from public, anon, authenticated, service_role;
grant execute on function app.require_platform_admin() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Criar clínica
-- ---------------------------------------------------------------------------
create or replace function public.platform_create_clinic(
  p_name text,
  p_slug text,
  p_country text,
  p_currency text,
  p_locale text,
  p_timezone text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  perform app.require_platform_admin();

  if p_name is null or length(btrim(p_name)) = 0 or length(p_name) > 120 then
    raise exception using errcode = '22023', message = 'invalid_name';
  end if;
  if p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(p_slug) not between 3 and 60 then
    raise exception using errcode = '22023', message = 'invalid_slug';
  end if;
  if (p_country, p_currency) not in (('BR', 'BRL'), ('PT', 'EUR')) then
    raise exception using errcode = '22023', message = 'invalid_country_currency';
  end if;
  if p_locale is null or p_locale not in ('pt-BR', 'pt-PT') then
    raise exception using errcode = '22023', message = 'invalid_locale';
  end if;
  if p_timezone is null or not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = p_timezone) then
    raise exception using errcode = '22023', message = 'invalid_timezone';
  end if;
  if exists (select 1 from public.organizations o where o.slug = p_slug) then
    raise exception using errcode = '23505', message = 'slug_taken';
  end if;

  insert into public.organizations (name, slug, country, currency, locale, timezone)
  values (btrim(p_name), p_slug, p_country, p_currency, p_locale, p_timezone)
  returning id into v_org;

  -- Só a clínica que ESTA chamada acabou de criar recebe os perfis padrão.
  perform app.seed_default_roles(v_org);
  insert into public.org_modules (organization_id, module_key, enabled) values (v_org, 'base', true);

  return v_org;
end;
$$;

revoke all on function public.platform_create_clinic(text, text, text, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_create_clinic(text, text, text, text, text, text) to authenticated;

-- Pergunta se DÁ para convidar o primeiro administrador. O servidor chama antes de mandar o
-- e-mail de convite, para não criar conta nem enviar e-mail por uma clínica que o banco
-- recusaria (a regra final continua em platform_invite_first_admin, com trava).
create or replace function public.platform_check_invite(p_org uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  if p_org is null or not exists (select 1 from public.organizations o where o.id = p_org) then
    raise exception using errcode = '22023', message = 'organization_not_found';
  end if;
  if exists (select 1 from public.memberships m where m.organization_id = p_org) then
    raise exception using errcode = '23505', message = 'clinic_already_has_members';
  end if;
end;
$$;

revoke all on function public.platform_check_invite(uuid) from public, anon, authenticated, service_role;
grant execute on function public.platform_check_invite(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Convidar o primeiro administrador (o usuário já foi criado no Auth pelo servidor,
-- com auth.admin.inviteUserByEmail; aqui só nasce o vínculo 'invited').
-- Só clínica SEM nenhum vínculo: não serve para entrar em clínica que já tem equipe.
-- ---------------------------------------------------------------------------
create or replace function public.platform_invite_first_admin(p_org uuid, p_email text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_role uuid;
  v_membership uuid;
begin
  perform app.require_platform_admin();

  -- Trava a linha da clínica: dois convites simultâneos não passam juntos pela regra
  -- "só clínica sem membros".
  perform 1 from public.organizations o where o.id = p_org for update;
  if not found then
    raise exception using errcode = '22023', message = 'organization_not_found';
  end if;
  if exists (select 1 from public.memberships m where m.organization_id = p_org) then
    raise exception using errcode = '23505', message = 'clinic_already_has_members';
  end if;
  if nullif(btrim(p_email), '') is null or length(p_email) > 320 then
    raise exception using errcode = '22023', message = 'invalid_email';
  end if;

  select u.id into v_user
    from auth.users u
   where lower(u.email) = lower(btrim(p_email)) and u.deleted_at is null
   order by u.created_at
   limit 1;
  if v_user is null then
    raise exception using errcode = '22023', message = 'user_not_found';
  end if;

  select r.id into v_role
    from public.roles r
   where r.organization_id = p_org and r.is_protected
   limit 1;
  if v_role is null then
    raise exception using errcode = '22023', message = 'admin_role_not_found';
  end if;

  insert into public.memberships (organization_id, user_id, role_id, collaborator_type, status)
  values (p_org, v_user, v_role, 'administrative', 'invited')
  returning id into v_membership;

  return v_membership;
end;
$$;

revoke all on function public.platform_invite_first_admin(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_invite_first_admin(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Quem foi convidado ativa o PRÓPRIO convite (depois de abrir o link e definir a senha).
-- Só mexe nos vínculos 'invited' do próprio auth.uid(); nunca em outro usuário.
-- ---------------------------------------------------------------------------
create or replace function public.activate_my_invitations()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  update public.memberships m
     set status = 'active'
   where m.user_id = auth.uid() and m.status = 'invited';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.activate_my_invitations() from public, anon, authenticated, service_role;
grant execute on function public.activate_my_invitations() to authenticated;

-- ---------------------------------------------------------------------------
-- Módulos e franquia de IA
-- ---------------------------------------------------------------------------
create or replace function public.platform_set_module(
  p_org uuid,
  p_key text,
  p_enabled boolean,
  p_allowance_cents bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();

  if p_org is null or not exists (select 1 from public.organizations o where o.id = p_org) then
    raise exception using errcode = '22023', message = 'organization_not_found';
  end if;
  if p_key is null or p_key not in ('auto_messages', 'ai_agent', 'internal_assistant', 'ai_records',
                                    'social_channels', 'web_chat') then
    raise exception using errcode = '22023', message = 'invalid_module';
  end if;
  if p_enabled is null or (p_allowance_cents is not null and p_allowance_cents < 0) then
    raise exception using errcode = '22023', message = 'invalid_module_value';
  end if;

  insert into public.org_modules (organization_id, module_key, enabled, ai_allowance_cents)
  values (p_org, p_key, p_enabled, p_allowance_cents)
  on conflict (organization_id, module_key)
  do update set enabled = excluded.enabled, ai_allowance_cents = excluded.ai_allowance_cents;
end;
$$;

revoke all on function public.platform_set_module(uuid, text, boolean, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_set_module(uuid, text, boolean, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- Leituras de administração (sem dado clínico)
-- ---------------------------------------------------------------------------
create or replace function public.platform_clinic_counts()
returns table (status text, total integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return query
    select s.status, count(o.id)::integer
      from (values ('trial'), ('active'), ('suspended'), ('closed')) as s(status)
      left join public.organizations o on o.status = s.status
     group by s.status
     order by array_position(array['trial', 'active', 'suspended', 'closed'], s.status);
end;
$$;

revoke all on function public.platform_clinic_counts() from public, anon, authenticated, service_role;
grant execute on function public.platform_clinic_counts() to authenticated;

create or replace function public.platform_list_clinics(
  p_search text default null,
  p_status text default null,
  p_country text default null
)
returns table (
  id uuid, name text, slug text, country text, currency text, status text,
  created_at timestamptz, members integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_like text;
begin
  perform app.require_platform_admin();
  if nullif(btrim(p_search), '') is not null then
    -- Escapa os curingas do LIKE: a busca é texto literal.
    v_like := '%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  return query
    select o.id, o.name, o.slug, o.country, o.currency, o.status, o.created_at,
           (select count(*)::integer from public.memberships m where m.organization_id = o.id)
      from public.organizations o
     where (v_like is null or o.name ilike v_like or o.slug ilike v_like)
       and (nullif(p_status, '') is null or o.status = p_status)
       and (nullif(p_country, '') is null or o.country = p_country)
     order by o.created_at desc, o.id
     limit 200;
end;
$$;

revoke all on function public.platform_list_clinics(text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_list_clinics(text, text, text) to authenticated;

create or replace function public.platform_get_clinic(p_org uuid)
returns table (
  id uuid, name text, slug text, country text, currency text, locale text, timezone text,
  status text, created_at timestamptz, members integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return query
    select o.id, o.name, o.slug, o.country, o.currency, o.locale, o.timezone, o.status, o.created_at,
           (select count(*)::integer from public.memberships m where m.organization_id = o.id)
      from public.organizations o
     where o.id = p_org;
end;
$$;

revoke all on function public.platform_get_clinic(uuid) from public, anon, authenticated, service_role;
grant execute on function public.platform_get_clinic(uuid) to authenticated;

create or replace function public.platform_list_modules(p_org uuid)
returns table (module_key text, enabled boolean, ai_allowance_cents bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return query
    select k.module_key, coalesce(om.enabled, false), om.ai_allowance_cents
      from (values ('auto_messages'), ('ai_agent'), ('internal_assistant'), ('ai_records'),
                   ('social_channels'), ('web_chat')) as k(module_key)
      left join public.org_modules om
        on om.organization_id = p_org and om.module_key = k.module_key
     order by array_position(
       array['auto_messages', 'ai_agent', 'internal_assistant', 'ai_records', 'social_channels', 'web_chat'],
       k.module_key);
end;
$$;

revoke all on function public.platform_list_modules(uuid) from public, anon, authenticated, service_role;
grant execute on function public.platform_list_modules(uuid) to authenticated;

create or replace function public.platform_list_members(p_org uuid)
returns table (user_id uuid, email text, role_name text, collaborator_type text, status text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return query
    select m.user_id, u.email::text, r.name, m.collaborator_type, m.status
      from public.memberships m
      join auth.users u on u.id = m.user_id
      left join public.roles r on r.id = m.role_id and r.organization_id = m.organization_id
     where m.organization_id = p_org
     order by m.created_at, m.id;
end;
$$;

revoke all on function public.platform_list_members(uuid) from public, anon, authenticated, service_role;
grant execute on function public.platform_list_members(uuid) to authenticated;
