-- Solicitar dados por link (tarefa 1.12): o paciente completa o próprio cadastro numa página sem
-- login (/c/<token>).
--
--  - O banco guarda só o sha256 do token. Um link aberto por paciente; vale 7 dias; usa uma vez.
--  - Quem cria: patients.edit E enxergar o paciente (alcance de patients.view). A gravação é só
--    por public.create_intake_link; o app não escreve direto na tabela.
--  - Consultar e enviar pelo link: só service_role (o servidor do app). A clínica e o paciente
--    vêm da LINHA DO LINK, nunca do que veio no pedido.
--  - O envio grava só a lista branca de campos. Nome, telefone, situação, seguro e clínica não
--    mudam pelo link, e campo vazio não apaga o que havia.
--  - Registro de atividades: origem 'api' e metadata.via = 'intake_link', sem usuário.
--  - Limite de 10 envios por hora por IP (só o sha256 do IP).

-- ---------------------------------------------------------------------------
-- Os links
-- ---------------------------------------------------------------------------
create table public.patient_intake_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  patient_id uuid not null,
  token_sha256 text not null unique check (token_sha256 ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz,
  -- Sem FK: sobrevive à exclusão do usuário.
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (id, organization_id),
  foreign key (patient_id, organization_id) references public.patients (id, organization_id)
);

create unique index patient_intake_links_one_open
  on public.patient_intake_links (organization_id, patient_id)
  where used_at is null and revoked_at is null;

comment on table public.patient_intake_links is
  'Link para o paciente completar o cadastro. Só o sha256 do token; um aberto por paciente.';

create trigger zz_guard_immutable_keys
  before update on public.patient_intake_links
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'patient_id', 'token_sha256', 'expires_at', 'created_at', 'created_by');

select app.enable_audit('public.patient_intake_links');

insert into app.audit_redacted_columns (column_name) values ('token_sha256')
on conflict do nothing;

revoke all on table public.patient_intake_links from public, anon, authenticated, service_role;
grant select on table public.patient_intake_links to authenticated;
alter table public.patient_intake_links enable row level security;

-- A subconsulta em patients passa pela RLS de patients: o alcance "só os meus" vale aqui também.
create policy patient_intake_links_select_editor
  on public.patient_intake_links for select to authenticated
  using (organization_id in (select app.orgs_with_permission('patients.edit'))
         and exists (select 1 from public.patients p
                      where p.id = patient_intake_links.patient_id
                        and p.organization_id = patient_intake_links.organization_id));

-- ---------------------------------------------------------------------------
-- Criar (revoga o aberto do paciente e cria o novo)
-- ---------------------------------------------------------------------------
create function public.create_intake_link(p_org uuid, p_patient_id uuid, p_token_sha256 text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_view text;
  v_id uuid;
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'patients.edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if p_token_sha256 is null or p_token_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'invalid_request';
  end if;

  v_view := app.permission_scope(p_org, 'patients.view');

  -- A trava na linha do paciente enfileira dois "criar" ao mesmo tempo.
  perform 1 from public.patients p
    where p.organization_id = p_org
      and p.id = p_patient_id
      and p.archived_at is null
      and (coalesce(v_view = 'team', false)
           or (coalesce(v_view = 'own', false) and app.is_my_patient(p_org, p.id)))
    for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'patient_not_found';
  end if;

  update public.patient_intake_links l
     set revoked_at = now()
   where l.organization_id = p_org
     and l.patient_id = p_patient_id
     and l.used_at is null
     and l.revoked_at is null;

  insert into public.patient_intake_links
    (organization_id, patient_id, token_sha256, expires_at, created_by)
  values (p_org, p_patient_id, p_token_sha256, now() + interval '7 days', auth.uid())
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.create_intake_link(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.create_intake_link(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Consultar (página pública). Nada do paciente sai daqui: só a clínica e o estado do link.
-- state: 'open', 'link_used', 'link_expired' ou 'link_revoked'. Hash desconhecido: nenhuma linha.
-- ---------------------------------------------------------------------------
create function public.intake_link_lookup(p_token_sha256 text)
returns table (state text, clinic_name text, country text, locale text, timezone text)
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when l.used_at is not null then 'link_used'
           when l.revoked_at is not null or p.archived_at is not null
                or o.status in ('suspended', 'closed') then 'link_revoked'
           when l.expires_at <= now() then 'link_expired'
           else 'open'
         end,
         o.name, o.country::text, o.locale::text, o.timezone::text
    from public.patient_intake_links l
    join public.organizations o on o.id = l.organization_id
    join public.patients p on p.id = l.patient_id and p.organization_id = l.organization_id
   where l.token_sha256 = p_token_sha256
$$;

revoke all on function public.intake_link_lookup(text)
  from public, anon, authenticated, service_role;
grant execute on function public.intake_link_lookup(text) to service_role;

-- ---------------------------------------------------------------------------
-- Registro de atividades: igual ao da 0.4; os papéis de confiança podem dizer por qual caminho
-- a escrita veio (app.audit_via -> metadata.via). Sessão de usuário não alcança este trecho.
-- ---------------------------------------------------------------------------
create or replace function app.current_audit_context(
  out origin text,
  out request_ip inet,
  out user_agent text,
  out requested_by uuid,
  out confirmed_by uuid,
  out extra jsonb
)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_headers jsonb;
  v_check jsonb;
  v_signed jsonb;
  v_role text;
  v_client_ip inet;
begin
  extra := '{}';
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
    if jsonb_typeof(v_headers) <> 'object' then
      v_headers := null;
    end if;
  exception when others then
    v_headers := null;
  end;

  -- 1) Contexto assinado pelo servidor do app.
  if v_headers is not null then
    v_check := app.audit_verified_context(v_headers);
    if v_check ->> 'status' = 'ok' then
      v_signed := v_check -> 'ctx';
      origin := v_signed ->> 'origin';
      request_ip := (v_signed ->> 'ip')::inet;
      user_agent := left(v_signed ->> 'userAgent', 512);
      requested_by := (v_signed ->> 'requestedBy')::uuid;
      confirmed_by := (v_signed ->> 'confirmedBy')::uuid;
      return;
    elsif v_check ->> 'status' = 'rejected' then
      -- Cabeçalho presente mas recusado: não vale, mas fica marcado (para investigar).
      extra := jsonb_build_object('audit_context', 'rejected', 'audit_context_reason', v_check ->> 'reason');
    end if;
  end if;

  -- Papel de quem chamou. Dentro de security definer, current_user é o dono; o GUC role
  -- continua sendo o papel da sessão (o PostgREST usa set local role).
  v_role := coalesce(nullif(current_setting('role', true), 'none'), session_user::text);

  -- 2) Papéis de confiança (scripts, workers, testes): contexto de set_audit_context.
  if v_role in ('postgres', 'service_role', 'supabase_admin') then
    origin := coalesce(nullif(current_setting('app.audit_origin', true), ''), 'system');
    begin
      request_ip := nullif(current_setting('app.audit_ip', true), '')::inet;
      requested_by := nullif(current_setting('app.audit_requested_by', true), '')::uuid;
      confirmed_by := nullif(current_setting('app.audit_confirmed_by', true), '')::uuid;
    exception when others then
      request_ip := null;
      requested_by := null;
      confirmed_by := null;
    end;
    user_agent := left(nullif(current_setting('app.audit_user_agent', true), ''), 512);
    if nullif(current_setting('app.audit_via', true), '') is not null then
      extra := extra || jsonb_build_object('via', left(current_setting('app.audit_via', true), 60));
    end if;
    return;
  end if;

  -- 3) Qualquer outro papel (authenticated, anon...): origem ui. O IP de x-forwarded-for
  -- não é verificado (o cliente pode mentir): vai para metadata.client_ip_unverified, nunca
  -- para request_ip. O user agent é só informativo.
  origin := 'ui';
  begin
    v_client_ip := nullif(btrim(split_part(v_headers ->> 'x-forwarded-for', ',', 1)), '')::inet;
  exception when others then
    v_client_ip := null;
  end;
  if v_client_ip is not null then
    extra := extra || jsonb_build_object('client_ip_unverified', host(v_client_ip));
  end if;
  user_agent := left(v_headers ->> 'user-agent', 512);
end;
$$;

revoke all on function app.current_audit_context() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Enviar pelo link. Só a lista branca; vazio não apaga; o link gasta na mesma transação.
-- Erros: link_invalid, link_used, link_revoked, link_expired, invalid_data.
-- ---------------------------------------------------------------------------
create function public.intake_link_submit(p_token_sha256 text, p_data jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.patient_intake_links;
  v_archived timestamptz;
  v_consent timestamptz;
  v_status text;
  v_zone text;
  v_data jsonb;
  v_birth date;
begin
  select * into v_link from public.patient_intake_links l
   where l.token_sha256 = p_token_sha256;
  if not found then
    raise exception 'link_invalid';
  end if;
  -- Travas na mesma ordem de create_intake_link (paciente, depois link): sem abraço mortal.
  select p.archived_at, p.guardian_consent_at, o.status, o.timezone
    into v_archived, v_consent, v_status, v_zone
    from public.patients p
    join public.organizations o on o.id = p.organization_id
   where p.id = v_link.patient_id and p.organization_id = v_link.organization_id
   for update of p;
  -- Relido já com a trava: dois envios ao mesmo tempo, só o primeiro passa.
  select * into v_link from public.patient_intake_links l
   where l.id = v_link.id
   for update;
  if v_link.used_at is not null then
    raise exception 'link_used';
  end if;
  if v_link.revoked_at is not null then
    raise exception 'link_revoked';
  end if;

  if v_status is null or v_archived is not null or v_status in ('suspended', 'closed') then
    raise exception 'link_revoked';
  end if;
  if v_link.expires_at <= now() then
    raise exception 'link_expired';
  end if;

  if p_data is null or jsonb_typeof(p_data) <> 'object' or octet_length(p_data::text) > 8192 then
    raise exception 'invalid_data';
  end if;
  -- Só texto preenchido: vazio, nulo e o que não for texto saem.
  select coalesce(jsonb_object_agg(e.key, btrim(e.value #>> '{}')), '{}')
    into v_data
    from jsonb_each(p_data) e
   where jsonb_typeof(e.value) = 'string' and btrim(e.value #>> '{}') <> '';

  perform app.set_audit_context('api', null, null);
  perform set_config('app.audit_via', 'intake_link', true);

  begin
    v_birth := (v_data ->> 'birth_date')::date;
    -- Com a autorização do responsável gravada, o nascimento não vira o de quem já era adulto.
    if v_consent is not null and v_birth is not null
       and v_birth <= ((v_consent at time zone v_zone)::date - interval '18 years')::date then
      raise exception 'invalid_data';
    end if;

    update public.patients p set
      preferred_name = coalesce(v_data ->> 'preferred_name', p.preferred_name),
      birth_date = coalesce(v_birth, p.birth_date),
      tax_id = coalesce(v_data ->> 'tax_id', p.tax_id),
      gender = coalesce(v_data ->> 'gender', p.gender),
      occupation = coalesce(v_data ->> 'occupation', p.occupation),
      email = coalesce(v_data ->> 'email', p.email),
      postal_code = coalesce(v_data ->> 'postal_code', p.postal_code),
      state = coalesce(v_data ->> 'state', p.state),
      city = coalesce(v_data ->> 'city', p.city),
      district = coalesce(v_data ->> 'district', p.district),
      street = coalesce(v_data ->> 'street', p.street),
      street_number = coalesce(v_data ->> 'street_number', p.street_number),
      complement = coalesce(v_data ->> 'complement', p.complement),
      emergency_name = coalesce(v_data ->> 'emergency_name', p.emergency_name),
      emergency_phone_e164 = coalesce(v_data ->> 'emergency_phone_e164', p.emergency_phone_e164),
      billing_kind = coalesce(v_data ->> 'billing_kind', p.billing_kind),
      billing_name = coalesce(v_data ->> 'billing_name', p.billing_name),
      billing_tax_id = coalesce(v_data ->> 'billing_tax_id', p.billing_tax_id),
      billing_email = coalesce(v_data ->> 'billing_email', p.billing_email),
      -- Empresa não tem telefone de faturação nem nascimento (como no cadastro pela tela).
      billing_phone_e164 = case
        when coalesce(v_data ->> 'billing_kind', p.billing_kind) = 'company' then null
        else coalesce(v_data ->> 'billing_phone_e164', p.billing_phone_e164) end,
      billing_birth_date = case
        when coalesce(v_data ->> 'billing_kind', p.billing_kind) = 'company' then null
        else coalesce((v_data ->> 'billing_birth_date')::date, p.billing_birth_date) end
    where p.id = v_link.patient_id and p.organization_id = v_link.organization_id;

    update public.patient_intake_links l set used_at = now() where l.id = v_link.id;
  exception
    when check_violation or invalid_datetime_format or datetime_field_overflow
      or invalid_text_representation then
      raise exception 'invalid_data';
  end;

  -- O resto da transação (se houver) não herda o contexto do link.
  perform set_config('app.audit_via', '', true);
  perform set_config('app.audit_origin', '', true);
end;
$$;

revoke all on function public.intake_link_submit(text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.intake_link_submit(text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Limite de envios por IP: 10 por hora. Sem organization_id: é de antes de saber a clínica, e
-- ninguém do app lê. Linhas com mais de um dia saem na própria função.
-- ---------------------------------------------------------------------------
create table app.intake_submit_attempts (
  id bigint generated always as identity primary key,
  ip_sha256 text not null check (ip_sha256 ~ '^[0-9a-f]{64}$'),
  attempted_at timestamptz not null default now()
);
create index intake_submit_attempts_ip_idx
  on app.intake_submit_attempts (ip_sha256, attempted_at);
revoke all on table app.intake_submit_attempts from public, anon, authenticated, service_role;
alter table app.intake_submit_attempts enable row level security;

create function public.intake_rate_note(p_ip_sha256 text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_ip_sha256 is null or p_ip_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'invalid_request';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('intake_rate:' || p_ip_sha256, 0));
  delete from app.intake_submit_attempts where attempted_at < now() - interval '1 day';
  if (select count(*) from app.intake_submit_attempts a
       where a.ip_sha256 = p_ip_sha256 and a.attempted_at > now() - interval '1 hour') >= 10 then
    return false;
  end if;
  insert into app.intake_submit_attempts (ip_sha256) values (p_ip_sha256);
  return true;
end;
$$;

revoke all on function public.intake_rate_note(text)
  from public, anon, authenticated, service_role;
grant execute on function public.intake_rate_note(text) to service_role;
