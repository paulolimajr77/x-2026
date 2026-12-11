-- Prova do consentimento do formulário público de pedido de dados (tarefa 1.47, PR B, item 5).
--
-- RGPD art. 7(1) e LGPD art. 8 §2: a clínica precisa PROVAR que o paciente concordou. Antes, o
-- "Li e concordo" de /c/<token> era exigido pela tela e descartado. Agora o envio grava, na mesma
-- transação que grava os dados e gasta o link, uma linha em public.patient_consents:
-- quem (o paciente do link), quando (UTC), o texto EXATO mostrado e a versão dele, em que
-- idioma, por qual canal e página (sem o token), e IP e navegador como prova de apoio.
--
--  - Quem grava: só public.intake_link_submit (service_role). Clínica, paciente e país vêm da
--    LINHA DO LINK, nunca de p_consent. Ninguém grava direto na tabela.
--  - Quem lê: patients.edit com o paciente visível (alcance "só os meus"). IP e navegador só
--    saem pela função de detalhe, nunca pela lista.
--  - Revogar: public.revoke_patient_consent (a clínica registra o pedido do paciente). Não apaga
--    dado: a base legal do atendimento não é o consentimento. Fica quem revogou, quando e o motivo.
--  - public.patient_intake_history passa a devolver o consentimento de cada pedido preenchido.

create table public.patient_consents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  patient_id uuid not null,
  intake_link_id uuid,
  kind text not null check (kind = 'intake_privacy'),
  text_version text not null check (char_length(text_version) between 1 and 40),
  text_shown text not null check (char_length(text_shown) between 1 and 4000),
  locale text not null check (locale in ('pt-BR', 'pt-PT')),
  country text not null check (country in ('BR', 'PT')),
  channel text not null check (channel = 'public_form'),
  -- /c/<id do link>: nunca o token.
  page_path text not null,
  accepted_at timestamptz not null default now(),
  ip text check (char_length(ip) <= 64),
  user_agent text check (char_length(user_agent) <= 512),
  revoked_at timestamptz,
  -- Sem FK: sobrevive à exclusão do usuário.
  revoked_by uuid,
  revoke_reason text check (char_length(revoke_reason) between 5 and 200),
  unique (id, organization_id),
  foreign key (patient_id, organization_id) references public.patients (id, organization_id),
  foreign key (intake_link_id, organization_id)
    references public.patient_intake_links (id, organization_id),
  check ((revoked_at is null) = (revoke_reason is null))
);

-- Um aceite por link (o link gasta uma vez); a lista junta por aqui.
create unique index patient_consents_one_per_link
  on public.patient_consents (intake_link_id) where intake_link_id is not null;
create index patient_consents_patient_idx
  on public.patient_consents (organization_id, patient_id, accepted_at desc);

comment on table public.patient_consents is
  'Aceite do termo no formulário público: texto exato, versão, hora, IP e navegador. Só o envio do link grava; revogar é da clínica.';

create trigger zz_guard_immutable_keys
  before update on public.patient_consents
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'patient_id', 'intake_link_id', 'kind', 'text_version', 'text_shown',
    'locale', 'country', 'channel', 'page_path', 'accepted_at', 'ip', 'user_agent');

select app.enable_audit('public.patient_consents');

revoke all on table public.patient_consents from public, anon, authenticated, service_role;
grant select on table public.patient_consents to authenticated;
alter table public.patient_consents enable row level security;

-- A subconsulta em patients passa pela RLS de patients: o alcance "só os meus" vale aqui também.
create policy patient_consents_select_editor
  on public.patient_consents for select to authenticated
  using (organization_id in (select app.orgs_with_permission('patients.edit'))
         and exists (select 1 from public.patients p
                      where p.id = patient_consents.patient_id
                        and p.organization_id = patient_consents.organization_id));

-- ---------------------------------------------------------------------------
-- Enviar pelo link, agora com o aceite. Igual a 20261208001720, mais o 3º argumento.
-- Erros: link_invalid, link_used, link_revoked, link_expired, consent_required, invalid_data.
-- ---------------------------------------------------------------------------
drop function public.intake_link_submit(text, jsonb);

create function public.intake_link_submit(p_token_sha256 text, p_data jsonb, p_consent jsonb)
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
  v_country text;
  v_data jsonb;
  v_birth date;
  v_text_version text;
  v_text_shown text;
  v_locale text;
begin
  select * into v_link from public.patient_intake_links l
   where l.token_sha256 = p_token_sha256;
  if not found then
    raise exception 'link_invalid';
  end if;
  -- Travas na mesma ordem de create_intake_link (paciente, depois link): sem abraço mortal.
  select p.archived_at, p.guardian_consent_at, o.status, o.timezone, o.country::text
    into v_archived, v_consent, v_status, v_zone, v_country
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

  -- Sem o texto lido e a versão dele não há prova: o envio inteiro é recusado.
  if p_consent is null or jsonb_typeof(p_consent) <> 'object' then
    raise exception 'consent_required';
  end if;
  v_text_version := nullif(btrim(p_consent ->> 'text_version'), '');
  v_text_shown := nullif(btrim(p_consent ->> 'text_shown'), '');
  v_locale := p_consent ->> 'locale';
  if v_text_version is null or v_text_shown is null or v_locale is null
     or v_locale not in ('pt-BR', 'pt-PT') then
    raise exception 'consent_required';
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

    -- Clínica, paciente, link e país vêm da linha do link; do pedido, só o que o paciente viu.
    insert into public.patient_consents
      (organization_id, patient_id, intake_link_id, kind, text_version, text_shown, locale,
       country, channel, page_path, ip, user_agent)
    values (v_link.organization_id, v_link.patient_id, v_link.id, 'intake_privacy',
            v_text_version, v_text_shown, v_locale, v_country, 'public_form',
            '/c/' || v_link.id,
            left(nullif(btrim(p_consent ->> 'ip'), ''), 64),
            left(nullif(btrim(p_consent ->> 'user_agent'), ''), 512));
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

revoke all on function public.intake_link_submit(text, jsonb, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.intake_link_submit(text, jsonb, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Revogar (a clínica registra o pedido do paciente). Não apaga nada.
-- ---------------------------------------------------------------------------
create function public.revoke_patient_consent(p_org uuid, p_consent_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_view text;
  v_patient uuid;
  v_revoked timestamptz;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'patients.edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if char_length(v_reason) not between 5 and 200 then
    raise exception using errcode = '22023', message = 'invalid_reason';
  end if;

  v_view := app.permission_scope(p_org, 'patients.view');
  select c.patient_id, c.revoked_at into v_patient, v_revoked
    from public.patient_consents c
   where c.id = p_consent_id and c.organization_id = p_org
   for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'consent_not_found';
  end if;
  perform 1 from public.patients p
    where p.organization_id = p_org
      and p.id = v_patient
      and (coalesce(v_view = 'team', false)
           or (coalesce(v_view = 'own', false) and app.is_my_patient(p_org, p.id)));
  if not found then
    raise exception using errcode = 'P0002', message = 'consent_not_found';
  end if;
  if v_revoked is not null then
    raise exception using errcode = '23514', message = 'already_revoked';
  end if;

  update public.patient_consents c
     set revoked_at = now(), revoked_by = auth.uid(), revoke_reason = v_reason
   where c.id = p_consent_id and c.organization_id = p_org;
end;
$$;

revoke all on function public.revoke_patient_consent(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.revoke_patient_consent(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Detalhe do aceite ("Ver o termo aceito"): é o único caminho que devolve IP e navegador.
-- ---------------------------------------------------------------------------
create function public.patient_consent_detail(p_org uuid, p_consent_id uuid)
returns table (
  id uuid,
  text_version text,
  text_shown text,
  locale text,
  page_path text,
  accepted_at timestamptz,
  ip text,
  user_agent text,
  revoked_at timestamptz,
  revoke_reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_view text;
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'patients.edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  v_view := app.permission_scope(p_org, 'patients.view');

  return query
    select c.id, c.text_version, c.text_shown, c.locale, c.page_path, c.accepted_at, c.ip,
           c.user_agent, c.revoked_at, c.revoke_reason
      from public.patient_consents c
     where c.id = p_consent_id
       and c.organization_id = p_org
       and exists (select 1 from public.patients p
                    where p.organization_id = p_org
                      and p.id = c.patient_id
                      and (coalesce(v_view = 'team', false)
                           or (coalesce(v_view = 'own', false) and app.is_my_patient(p_org, p.id))));
  if not found then
    raise exception using errcode = 'P0002', message = 'consent_not_found';
  end if;
end;
$$;

revoke all on function public.patient_consent_detail(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.patient_consent_detail(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Histórico do pedido de dados: igual a 20261208003010, mais o aceite de cada pedido
-- preenchido (sem IP nem navegador) e, se revogado, quem revogou e o motivo.
-- ---------------------------------------------------------------------------
drop function public.patient_intake_history(uuid, uuid);

create function public.patient_intake_history(p_org uuid, p_patient_id uuid)
returns table (
  id uuid,
  channel text,
  status text,
  created_at timestamptz,
  created_by_name text,
  used_at timestamptz,
  expires_at timestamptz,
  consent_id uuid,
  consent_accepted_at timestamptz,
  consent_text_version text,
  consent_revoked_at timestamptz,
  consent_revoked_by_name text,
  consent_revoke_reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_view text;
  v_team boolean := app.has_permission(p_org, 'clinic_settings.team_view');
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'patients.edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  v_view := app.permission_scope(p_org, 'patients.view');
  perform 1 from public.patients p
    where p.organization_id = p_org
      and p.id = p_patient_id
      and (coalesce(v_view = 'team', false)
           or (coalesce(v_view = 'own', false) and app.is_my_patient(p_org, p.id)));
  if not found then
    raise exception using errcode = 'P0002', message = 'patient_not_found';
  end if;

  return query
    select l.id,
           l.channel,
           case
             when l.used_at is not null then 'filled'
             when l.revoked_at is not null and l.revoked_at < l.expires_at then 'replaced'
             when l.expires_at <= now() then 'expired'
             else 'open'
           end,
           l.created_at,
           -- O mesmo nome que public.org_directory mostra (perfil, cadastro, parte do e-mail).
           coalesce(nullif(btrim(up.preferred_name), ''),
                    nullif(btrim(up.full_name), ''),
                    nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
                    nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
                    -- a parte do e-mail só para quem vê a equipe ou é a própria pessoa (1.32-J2)
                    case when v_team or l.created_by = auth.uid()
                         then split_part(u.email::text, '@', 1) end),
           l.used_at,
           l.expires_at,
           c.id,
           c.accepted_at,
           c.text_version,
           c.revoked_at,
           case when c.revoked_by is null then null else
             coalesce(nullif(btrim(rp.preferred_name), ''),
                      nullif(btrim(rp.full_name), ''),
                      nullif(btrim(ru.raw_user_meta_data ->> 'full_name'), ''),
                      nullif(btrim(ru.raw_user_meta_data ->> 'name'), ''),
                      case when v_team or c.revoked_by = auth.uid()
                           then split_part(ru.email::text, '@', 1) end)
           end,
           c.revoke_reason
      from public.patient_intake_links l
      left join public.user_profiles up on up.user_id = l.created_by
      left join auth.users u on u.id = l.created_by
      left join public.patient_consents c
        on c.intake_link_id = l.id and c.organization_id = l.organization_id
      left join public.user_profiles rp on rp.user_id = c.revoked_by
      left join auth.users ru on ru.id = c.revoked_by
     where l.organization_id = p_org
       and l.patient_id = p_patient_id
     order by l.created_at desc, l.id desc;
end;
$$;

revoke all on function public.patient_intake_history(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.patient_intake_history(uuid, uuid) to authenticated;
