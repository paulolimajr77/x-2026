-- Correções da auditoria de segurança de 07/12, PR 2: banco e permissões (tarefa 1.32).
-- Número acima da última migration da main (regra de 07/12); o plano reservava 001600.
--
--  C. public.log_event deixa de ser chamável pela API (nenhuma tela a usa; só funções do banco
--     security definer, que continuam podendo). Paciente informado tem de ser da clínica.
--  D. public.team_check_invite devolve só 'ok' (ou os erros de antes): a API não revela mais se
--     o e-mail tem conta. Quem tem conta é descoberto por public.team_invite_kind, só
--     service_role, chamada pelo servidor; public.team_invite_target deixa de devolver o tipo.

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
