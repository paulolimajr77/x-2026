-- Meu perfil (tarefa 1.8): dados da pessoa, cor e visão da agenda, diretório da clínica e
-- sessões ativas.
--
--  - public.user_profiles é dado da PESSOA (vale em todas as clínicas dela): sem
--    organization_id, e cada um lê e grava SÓ a própria linha. O registro de atividades das
--    mudanças fica sem clínica (nenhuma clínica o lê), com entity_id = a pessoa.
--  - memberships ganha dados profissionais e preferências de agenda (valem por clínica).
--  - Colegas só conhecem o nome de alguém por public.org_directory (membro ativo) e
--    public.team_list; perfil de quem ainda não aceitou o convite não é exposto.
--  - my_sessions / end_my_session leem e apagam auth.sessions SÓ do usuário da sessão.

-- ---------------------------------------------------------------------------
-- Registro de atividades: tabela sem coluna id identificada pela pessoa.
-- Igual à da 0.4; muda só o entity_id de public.user_profiles.
-- ---------------------------------------------------------------------------
create or replace function app.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_src jsonb;
  v_changed text[];
  v_org uuid;
  v_patient uuid;
  v_entity_id text;
  v_ctx record;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    v_old := to_jsonb(old);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    v_new := to_jsonb(new);
  end if;

  if tg_op = 'UPDATE' then
    if v_old = v_new then
      return null; -- update que não muda nada não é registrado
    end if;
    select array_agg(k order by k) into v_changed
      from jsonb_object_keys(v_new) as k
     where (v_new -> k) is distinct from (v_old -> k);
  end if;

  v_src := coalesce(v_new, v_old);

  -- Clínica da linha: em organizations é o próprio id.
  if tg_table_schema = 'public' and tg_table_name = 'organizations' then
    v_org := (v_src ->> 'id')::uuid;
  elsif v_src ? 'organization_id' then
    v_org := (v_src ->> 'organization_id')::uuid;
  end if;

  if tg_table_schema = 'public' and tg_table_name = 'patients' then
    v_patient := (v_src ->> 'id')::uuid;
  elsif v_src ? 'patient_id' then
    v_patient := (v_src ->> 'patient_id')::uuid;
  end if;

  -- Tabela sem coluna id (chave composta) fica com entity_id nulo; o perfil é a própria pessoa.
  v_entity_id := v_src ->> 'id';
  if tg_table_schema = 'public' and tg_table_name = 'user_profiles' then
    v_entity_id := v_src ->> 'user_id';
  end if;

  select * into v_ctx from app.current_audit_context();

  insert into app.audit_log (
    organization_id, actor_user_id, origin, action, entity, entity_id, patient_id,
    before, after, changed_fields, request_ip, user_agent, requested_by, confirmed_by, metadata
  ) values (
    v_org, auth.uid(), v_ctx.origin, lower(tg_op), tg_table_schema || '.' || tg_table_name,
    v_entity_id, v_patient,
    app.audit_redact(v_old), app.audit_redact(v_new), v_changed,
    v_ctx.request_ip, v_ctx.user_agent, v_ctx.requested_by, v_ctx.confirmed_by, v_ctx.extra
  );

  return null;
end;
$$;

revoke all on function app.audit_row_change() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Dados da pessoa
-- ---------------------------------------------------------------------------
create table public.user_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null
    check (char_length(btrim(full_name)) > 0 and char_length(full_name) <= 120),
  preferred_name text check (char_length(preferred_name) <= 60),
  phone_e164 text check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  birth_date date,
  tax_id text check (char_length(tax_id) <= 20),
  emergency_name text check (char_length(emergency_name) <= 120),
  emergency_phone_e164 text check (emergency_phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  postal_code text check (char_length(postal_code) <= 12),
  state text check (char_length(state) <= 60),
  city text check (char_length(city) <= 80),
  district text check (char_length(district) <= 80),
  street text check (char_length(street) <= 120),
  street_number text check (char_length(street_number) <= 20),
  complement text check (char_length(complement) <= 80),
  updated_at timestamptz not null default now()
);

comment on table public.user_profiles is
  'Dados da pessoa (não da clínica): cada usuário lê e grava só a própria linha.';

create or replace function app.touch_user_profile()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function app.touch_user_profile() from public, anon, authenticated, service_role;

create trigger user_profiles_touch
  before insert or update on public.user_profiles
  for each row execute function app.touch_user_profile();

create trigger zz_guard_immutable_keys
  before update on public.user_profiles
  for each row execute function app.guard_immutable_keys('user_id');

select app.enable_audit('public.user_profiles');

revoke all on table public.user_profiles from public, anon, authenticated, service_role;
grant select, insert, update on table public.user_profiles to authenticated;
grant select on table public.user_profiles to service_role;

alter table public.user_profiles enable row level security;

create policy user_profiles_select_own
  on public.user_profiles for select to authenticated
  using (user_id = auth.uid());

create policy user_profiles_insert_own
  on public.user_profiles for insert to authenticated
  with check (user_id = auth.uid());

create policy user_profiles_update_own
  on public.user_profiles for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Quem já existe ganha o nome: metadado full_name/name, senão a parte do e-mail antes do "@".
insert into public.user_profiles (user_id, full_name)
select s.id, s.full_name
  from (
    select u.id,
           left(coalesce(
             nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
             nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
             nullif(btrim(split_part(u.email, '@', 1)), '')
           ), 120) as full_name
      from auth.users u
     where u.deleted_at is null
  ) s
 where s.full_name is not null
on conflict (user_id) do nothing;

-- ---------------------------------------------------------------------------
-- Cores da agenda (mesma lista e ordem de lib/agenda/colors.ts; violeta é só da IA)
-- ---------------------------------------------------------------------------
create or replace function app.agenda_color_keys()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'petrol', 'blue', 'terracotta', 'wine', 'green', 'mustard',
    'red', 'indigo', 'cyan', 'brown', 'slate', 'pink'
  ]::text[]
$$;

revoke all on function app.agenda_color_keys() from public, anon;
grant execute on function app.agenda_color_keys() to authenticated, service_role;

alter table public.memberships
  add column council text check (char_length(council) <= 40),
  add column council_number text check (char_length(council_number) <= 30),
  add column specialty text check (char_length(specialty) <= 60),
  add column agenda_color text
    constraint memberships_agenda_color_check check (agenda_color = any (app.agenda_color_keys())),
  add column agenda_default_view text not null default 'auto'
    constraint memberships_agenda_default_view_check
    check (agenda_default_view in ('auto', 'day', 'three_days', 'week', 'month', 'rooms'));

-- A cor menos usada entre ativos e convidados DA CLÍNICA; empate segue a ordem da lista.
create or replace function app.next_agenda_color(p_org uuid)
returns text
language sql
volatile
set search_path = ''
as $$
  select k.key
    from unnest(app.agenda_color_keys()) with ordinality as k(key, ord)
    left join public.memberships m
      on m.organization_id = p_org
     and m.agenda_color = k.key
     and m.status in ('active', 'invited')
   group by k.key, k.ord
   order by count(m.id), k.ord
   limit 1
$$;

revoke all on function app.next_agenda_color(uuid) from public, anon, authenticated, service_role;

create or replace function app.fill_agenda_color()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.agenda_color is null then
    new.agenda_color := app.next_agenda_color(new.organization_id);
  end if;
  return new;
end;
$$;

revoke all on function app.fill_agenda_color() from public, anon, authenticated, service_role;

-- O nome vem depois de zz_guard_membership_limit na ordem alfabética: quando a cor é escolhida
-- a clínica já está travada, e dois convites ao mesmo tempo não contam a mesma situação.
create trigger zz_set_agenda_color
  before insert on public.memberships
  for each row execute function app.fill_agenda_color();

-- Vínculos que já existem, um a um, por clínica: ativos e convidados primeiro, por chegada.
do $$
declare
  m record;
begin
  for m in
    select id, organization_id from public.memberships
     where agenda_color is null
     order by organization_id, (status = 'inactive'), created_at, id
  loop
    update public.memberships
       set agenda_color = app.next_agenda_color(m.organization_id)
     where id = m.id;
  end loop;
end;
$$;

alter table public.memberships alter column agenda_color set not null;

-- ---------------------------------------------------------------------------
-- Preferências do PRÓPRIO vínculo. Nulo = não mexe.
-- ---------------------------------------------------------------------------
create or replace function public.set_my_membership_prefs(
  p_org uuid, p_agenda_color text, p_agenda_default_view text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or p_org is null or p_org not in (select app.user_org_ids()) then
    raise exception using errcode = '42501', message = 'not_member';
  end if;
  if (p_agenda_color is not null and not p_agenda_color = any (app.agenda_color_keys()))
     or (p_agenda_default_view is not null and p_agenda_default_view not in
         ('auto', 'day', 'three_days', 'week', 'month', 'rooms')) then
    raise exception using errcode = '22023', message = 'invalid_value';
  end if;
  update public.memberships m
     set agenda_color = coalesce(p_agenda_color, m.agenda_color),
         agenda_default_view = coalesce(p_agenda_default_view, m.agenda_default_view)
   where m.organization_id = p_org and m.user_id = auth.uid() and m.status = 'active';
end;
$$;

-- ---------------------------------------------------------------------------
-- Dados profissionais de quem está na equipe: chave team_manage E a mesma hierarquia de
-- team_update_member (só edita quem poderia entregar o perfil atual da pessoa).
-- Texto vazio apaga; cor nula mantém.
-- ---------------------------------------------------------------------------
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
  perform app.team_require(p_org, 'clinic_settings.team_manage');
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

-- ---------------------------------------------------------------------------
-- Nomes dos colegas (agenda, vendas, Início). Só para membro ATIVO da clínica. De quem ainda
-- não aceitou o convite o nome é só a parte do e-mail: nem perfil nem metadado da conta (a
-- clínica só conhece o e-mail que convidou).
-- ---------------------------------------------------------------------------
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
begin
  if auth.uid() is null or p_org is null or p_org not in (select app.user_org_ids()) then
    raise exception using errcode = '42501', message = 'not_member';
  end if;
  return query
    select m.user_id,
           case when m.status = 'invited' then split_part(u.email::text, '@', 1)
                else coalesce(
                  nullif(btrim(p.preferred_name), ''),
                  nullif(btrim(p.full_name), ''),
                  nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
                  nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
                  split_part(u.email::text, '@', 1))
           end,
           m.job_title, m.collaborator_type, m.agenda_color, m.status
      from public.memberships m
      join auth.users u on u.id = m.user_id
      left join public.user_profiles p on p.user_id = m.user_id
     where m.organization_id = p_org
     order by m.created_at, m.id;
end;
$$;

-- Igual à da 1.6; o nome passa a preferir o do perfil da pessoa (fora convite pendente).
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
           coalesce(
             nullif(btrim(p.full_name), ''),
             nullif(btrim(coalesce(u.raw_user_meta_data ->> 'full_name', '')), '')
           ),
           m.job_title, m.role_id, r.name, m.collaborator_type, m.status, m.invited_at
      from public.memberships m
      join auth.users u on u.id = m.user_id
      left join public.user_profiles p on p.user_id = m.user_id and m.status <> 'invited'
      left join public.roles r on r.id = m.role_id and r.organization_id = m.organization_id
     where m.organization_id = p_org
     order by (m.status = 'inactive'), (m.status = 'invited'), m.created_at, m.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Sessões de entrada do próprio usuário. O dono das funções é quem aplica a migration
-- (postgres no local, supabase_admin na VPS), que alcança o esquema auth.
-- plpgsql: as colunas de auth.sessions só são conferidas na execução.
-- ---------------------------------------------------------------------------
-- Sessão que ainda vale: não vencida e usada nas últimas 168 h (a mesma inatividade do Auth,
-- GOTRUE_SESSIONS_INACTIVITY_TIMEOUT). refreshed_at (UTC sem fuso) é a última renovação.
create or replace function app.session_is_live(
  p_not_after timestamptz, p_refreshed_at timestamp, p_updated_at timestamptz,
  p_created_at timestamptz
)
returns boolean
language sql
stable
set search_path = ''
as $$
  select (p_not_after is null or p_not_after > now())
     and coalesce(p_refreshed_at at time zone 'UTC', p_updated_at, p_created_at)
         > now() - interval '168 hours'
$$;

revoke all on function app.session_is_live(timestamptz, timestamp, timestamptz, timestamptz)
  from public, anon, authenticated, service_role;

-- O token de acesso continua assinado e válido por até uma hora depois de a sessão acabar.
-- Quem mexe em sessões tem de apresentar uma sessão que exista, seja dele e ainda valha.
create or replace function app.require_live_session()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  if not exists (
    select 1 from auth.sessions s
     where s.id::text = auth.jwt() ->> 'session_id'
       and s.user_id = auth.uid()
       and app.session_is_live(s.not_after, s.refreshed_at, s.updated_at, s.created_at)
  ) then
    raise exception using errcode = '42501', message = 'session_not_active';
  end if;
end;
$$;

revoke all on function app.require_live_session() from public, anon, authenticated, service_role;

create or replace function public.my_sessions()
returns table (
  id uuid, created_at timestamptz, updated_at timestamptz, user_agent text, ip text,
  is_current boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_current text := auth.jwt() ->> 'session_id';
begin
  perform app.require_live_session();
  return query
    select s.id, s.created_at,
           -- a última renovação é o último uso
           coalesce(s.refreshed_at at time zone 'UTC', s.updated_at, s.created_at),
           s.user_agent, host(s.ip),
           coalesce(s.id::text = v_current, false)
      from auth.sessions s
     where s.user_id = auth.uid()
       and app.session_is_live(s.not_after, s.refreshed_at, s.updated_at, s.created_at)
     order by 6 desc, 3 desc, 1;
end;
$$;

-- ---------------------------------------------------------------------------
-- Evento novo: sessão encerrada pela própria pessoa.
-- ---------------------------------------------------------------------------
alter table app.audit_log drop constraint audit_log_action_check;
alter table app.audit_log add constraint audit_log_action_check
  check (action in ('insert', 'update', 'delete', 'read', 'login', 'logout', 'login_failed',
                    'export', 'print', 'password_reset_requested', 'password_changed',
                    'invite_accepted', 'session_ended'));

-- log_auth_event: igual à da 1.5a, só com a ação nova aceita.
create or replace function public.log_auth_event(
  p_action text,
  p_email text,
  p_metadata jsonb,
  p_user_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_email_hash text;
  v_ip inet;
  v_ua text;
  v_meta jsonb := '{}';
  v_orgs uuid[];
  v_org uuid;
begin
  if p_action is null or p_action not in ('login', 'logout', 'login_failed', 'password_reset_requested', 'password_changed', 'invite_accepted', 'session_ended') then
    raise exception using errcode = '22023', message = 'invalid_action';
  end if;
  if length(coalesce(p_email, '')) > 320
     or pg_column_size(coalesce(p_metadata, '{}')) > 8192
     or (p_metadata is not null and jsonb_typeof(p_metadata) <> 'object') then
    raise exception using errcode = '22023', message = 'invalid_event';
  end if;

  -- Usuário: o id da sessão (se existir de fato) ou o dono do e-mail.
  if p_user_id is not null then
    select u.id into v_user from auth.users u where u.id = p_user_id and u.deleted_at is null;
  elsif nullif(btrim(p_email), '') is not null then
    select u.id into v_user
      from auth.users u
     where lower(u.email) = lower(btrim(p_email))
       and u.deleted_at is null
     order by u.created_at
     limit 1;
  end if;

  if nullif(btrim(p_email), '') is not null then
    v_email_hash := encode(extensions.digest(lower(btrim(p_email)), 'sha256'), 'hex');
    v_meta := v_meta || jsonb_build_object('email_sha256', v_email_hash);
  end if;

  begin
    v_ip := nullif(btrim(p_metadata ->> 'ip'), '')::inet;
  exception when others then
    v_ip := null;
  end;
  if v_ip is not null then
    v_meta := v_meta || jsonb_build_object('client_ip_unverified', host(v_ip));
  end if;
  v_ua := left(nullif(p_metadata ->> 'user_agent', ''), 200);
  if (p_metadata ->> 'provider') in ('password', 'google') then
    v_meta := v_meta || jsonb_build_object('provider', p_metadata ->> 'provider');
  end if;

  if v_user is not null then
    select array_agg(m.organization_id order by m.created_at, m.organization_id)
      into v_orgs
      from public.memberships m
     where m.user_id = v_user
       and m.status = 'active';
  end if;

  if v_orgs is null or cardinality(v_orgs) = 0 then
    v_orgs := array[null::uuid];
  end if;

  if p_action = 'login_failed' and v_user is not null then
    v_meta := v_meta || jsonb_build_object('target_user_id', v_user);
  end if;

  -- Tentativas simultâneas do mesmo e-mail se enfileiram: o colapso vale também entre elas.
  if p_action = 'login_failed' and v_email_hash is not null then
    perform pg_advisory_xact_lock(hashtextextended(v_email_hash, 0));
  end if;

  foreach v_org in array v_orgs loop
    if p_action = 'login_failed' and v_email_hash is not null and exists (
      select 1 from app.audit_log l
       where l.action = 'login_failed'
         and (case when v_org is null then l.organization_id is null else l.organization_id = v_org end)
         and l.metadata ->> 'email_sha256' = v_email_hash
         and l.occurred_at > now() - interval '5 minutes'
    ) then
      continue;
    end if;
    insert into app.audit_log (
      organization_id, actor_user_id, origin, action, entity, entity_id,
      request_ip, user_agent, metadata
    ) values (
      v_org, case when p_action = 'login_failed' then null else v_user end,
      'ui', p_action, 'auth.session', null,
      null, v_ua, v_meta
    );
  end loop;
end;
$$;

revoke all on function public.log_auth_event(text, text, jsonb, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.log_auth_event(text, text, jsonb, uuid) to service_role;

-- Encerra UMA sessão própria que não seja a atual. Sessão de outra pessoa (ou inexistente):
-- nada acontece e nada é revelado. Apagar a sessão apaga os tokens de renovação dela.
create or replace function public.end_my_session(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_headers jsonb;
begin
  perform app.require_live_session();
  -- Quem tem segundo fator só derruba aparelhos depois de passar por ele nesta sessão.
  if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' and exists (
    select 1 from auth.mfa_factors f
     where f.user_id = auth.uid() and f.status::text = 'verified'
  ) then
    raise exception using errcode = '42501', message = 'mfa_required';
  end if;
  if p_session_id::text = auth.jwt() ->> 'session_id' then
    raise exception using errcode = '22023', message = 'cannot_end_current';
  end if;
  delete from auth.sessions s where s.id = p_session_id and s.user_id = auth.uid();
  if not found then
    return;
  end if;
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    v_headers := null;
  end;
  perform public.log_auth_event(
    'session_ended', null,
    jsonb_strip_nulls(jsonb_build_object('user_agent', v_headers ->> 'user-agent')),
    auth.uid());
end;
$$;

-- ---------------------------------------------------------------------------
-- Limite de tentativas da troca de senha, por pessoa: o mesmo mecanismo dos pedidos de e-mail,
-- com o tipo password_check (sha256 do id do usuário) e 5 por hora; os de e-mail seguem em 3.
-- ---------------------------------------------------------------------------
alter table app.email_requests drop constraint email_requests_kind_check;
alter table app.email_requests add constraint email_requests_kind_check
  check (kind in ('recovery', 'invite', 'magiclink', 'team_check', 'team_check_org', 'team_add_org',
                  'password_check'));

create or replace function public.allow_email_request(p_email_sha256 text, p_kind text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if p_email_sha256 is null or p_email_sha256 !~ '^[0-9a-f]{64}$'
     or p_kind is null or p_kind not in ('recovery', 'invite', 'magiclink', 'password_check') then
    raise exception using errcode = '22023', message = 'invalid_request';
  end if;

  -- Pedidos simultâneos do mesmo e-mail se enfileiram: a contagem vale entre eles.
  perform pg_advisory_xact_lock(hashtextextended(p_email_sha256 || ':' || p_kind, 0));
  delete from app.email_requests where requested_at < now() - interval '1 day';

  if (select count(*) from app.email_requests r
       where r.email_sha256 = p_email_sha256 and r.kind = p_kind
         and r.requested_at > now() - interval '1 hour')
     >= (case when p_kind = 'password_check' then 5 else 3 end) then
    return false;
  end if;
  insert into app.email_requests (email_sha256, kind) values (p_email_sha256, p_kind);
  return true;
end;
$$;
revoke all on function public.allow_email_request(text, text) from public, anon, authenticated, service_role;
grant execute on function public.allow_email_request(text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Privilégios: só authenticated executa (cada função confere por dentro)
-- ---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.set_my_membership_prefs(uuid,text,text)',
    'public.team_set_professional_info(uuid,uuid,text,text,text,text)',
    'public.org_directory(uuid)',
    'public.team_list(uuid)',
    'public.my_sessions()',
    'public.end_my_session(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end
$$;
