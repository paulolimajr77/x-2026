-- Tarefa 2.6c: várias chaves por provedor (nome), padrão da clínica, IA incluída por clínica (só a
-- plataforma escreve) e "minhas chaves primeiro". Sai a chave global da plataforma (2.6).
--
--  - Cifrado da chave própria: contexto ai:org:<clínica>:<provedor>; da incluída:
--    ai:included:<clínica>:<id>. Nenhum dos dois vai ao registro de atividades.
--  - O banco só entrega os CANDIDATOS de cada uso; quem escolhe é lib/ai/choice.ts.
--  - Escritas se enfileiram por clínica (pg_advisory_xact_lock 'ai_config:<clínica>'): desativar ou
--    excluir uma chave e apontar para ela nunca passam os dois.

-- ---------------------------------------------------------------------------
-- Sai a chave global
-- ---------------------------------------------------------------------------
-- decisão do dono 13/12: chave global excluída; ponto de volta = dump da publicação
delete from app.platform_ai_point_defaults;
delete from app.platform_ai_credentials;

drop function public.platform_get_ai_settings();
drop function public.platform_set_ai_credential(text, text, text, text);
drop function public.platform_delete_ai_credential(text);
drop function public.platform_get_ai_point_defaults();
drop function public.platform_set_ai_point_default(text, text, text);
drop function public.platform_ai_credential_secret(text);
drop table app.platform_ai_point_defaults;
drop table app.platform_ai_credentials;

-- Funções da clínica que mudam de assinatura ou de retorno.
drop function public.save_ai_credential(uuid, text, text, text, text, boolean);
drop function public.set_ai_credential_enabled(uuid, text, boolean);
drop function public.delete_ai_credential(uuid, text);
drop function public.set_ai_point_model(uuid, text, text, text);
drop function public.ai_point_overview(uuid);
drop function public.record_ai_credential_test(uuid, text, text);
drop function public.ai_credential_secret(uuid, text);
drop function public.ai_config_for_call(uuid, text);

-- ---------------------------------------------------------------------------
-- Usos: espelha POINTS (lib/ai/points.ts). Nulo = uso desconhecido.
-- ---------------------------------------------------------------------------
create or replace function app.ai_point_module(p_point text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_point in ('agent_turn', 'agent_preview', 'followup_turn', 'conversation_classify',
                     'memory_summarize', 'kb_index', 'kb_search', 'audio_transcribe',
                     'image_describe', 'improve_judge', 'improve_distill') then 'ai_agent'
    when p_point = 'assistant' then 'internal_assistant'
    when p_point in ('records_draft', 'records_transcribe') then 'ai_records'
  end
$$;

-- Uso especialista (embeddings, transcrição) só com quem tem esses modelos. Espelha providerServes.
create function app.ai_provider_serves(p_point text, p_provider text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_point not in ('kb_index', 'kb_search', 'audio_transcribe', 'records_transcribe')
      or p_provider in ('openai', 'google', 'custom')
$$;
revoke all on function app.ai_provider_serves(text, text)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Chave da clínica: nome, várias por provedor, validação e modelos
-- ---------------------------------------------------------------------------
alter table public.ai_point_models
  drop constraint ai_point_models_organization_id_provider_fkey,
  drop constraint ai_point_models_point_check,
  drop constraint ai_point_models_check,
  add column credential_id uuid;

alter table public.ai_credentials
  drop constraint ai_credentials_organization_id_provider_key,
  add column label text,
  add column models_available text[],
  add column validated_at timestamptz,
  add column validation_error text
    check (validation_error in ('invalid_key', 'unreachable', 'blocked'));

update public.ai_credentials
   set label = provider,
       validated_at = case when last_test_status = 'ok' then last_test_at end,
       validation_error = nullif(last_test_status, 'ok');

alter table public.ai_credentials
  alter column label set not null,
  add constraint ai_credentials_label_check
    check (length(label) between 1 and 60 and label !~ '^\s|\s$'),
  add unique (organization_id, label),
  drop column last_test_at,
  drop column last_test_status;

-- Modelo por uso: aponta a chave pelo id; os usos antigos ganham os nomes novos.
-- A guarda não deixa trocar `point`; desligada só para este remapeamento.
alter table public.ai_point_models disable trigger zz_guard_immutable_keys;

update public.ai_point_models m
   set credential_id = c.id,
       point = case m.point
         when 'attendance' then 'agent_turn'
         when 'followup' then 'followup_turn'
         when 'classifier' then 'conversation_classify'
         when 'records' then 'records_draft'
         when 'embeddings' then 'kb_search'
         else m.point
       end
  from public.ai_credentials c
 where c.organization_id = m.organization_id and c.provider = m.provider;

insert into public.ai_point_models
  (organization_id, point, provider, model, credential_id, updated_at, updated_by)
select organization_id, 'kb_index', provider, model, credential_id, updated_at, updated_by
  from public.ai_point_models
 where point = 'kb_search';

alter table public.ai_point_models enable trigger zz_guard_immutable_keys;

alter table public.ai_point_models
  alter column credential_id set not null,
  add foreign key (credential_id, organization_id)
    references public.ai_credentials (id, organization_id),
  add constraint ai_point_models_point_check check (app.ai_point_module(point) is not null),
  add constraint ai_point_models_check check (app.ai_provider_serves(point, provider));

comment on table public.ai_point_models is
  'Uso de IA com chave própria e modelo escolhidos. Sem linha, vale o padrão da clínica ou a IA incluída.';

-- ---------------------------------------------------------------------------
-- Padrão da clínica e ordem
-- ---------------------------------------------------------------------------
create table public.ai_org_model_default (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  credential_id uuid not null,
  model text not null check (model ~ '^[A-Za-z0-9._:/-]{1,120}$'),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  foreign key (credential_id, organization_id)
    references public.ai_credentials (id, organization_id)
);

comment on table public.ai_org_model_default is
  'Chave própria e modelo padrão da clínica para os usos sem escolha própria.';

create trigger zz_guard_immutable_keys
  before update on public.ai_org_model_default
  for each row execute function app.guard_immutable_keys('organization_id');
create trigger ai_org_model_default_touch
  before update on public.ai_org_model_default
  for each row execute function app.touch_updated_at();
select app.enable_audit('public.ai_org_model_default');

alter table public.ai_org_model_default enable row level security;
create policy ai_org_model_default_select on public.ai_org_model_default
  for select to authenticated
  using (app.has_permission(organization_id, 'ai_channels.agents_view'));
revoke all on table public.ai_org_model_default from public, anon, authenticated, service_role;
grant select on table public.ai_org_model_default to authenticated, service_role;

-- authenticated só tem SELECT em organizations: muda apenas por set_ai_own_keys_first.
alter table public.organizations add column ai_own_keys_first boolean not null default false;

-- ---------------------------------------------------------------------------
-- IA incluída, por clínica. Só a plataforma escreve (funções platform_*).
-- ---------------------------------------------------------------------------
create table app.org_platform_ai_credentials (
  id uuid primary key,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null
    check (provider in ('anthropic', 'openai', 'google', 'openrouter', 'deepseek', 'custom')),
  label text not null check (length(label) between 1 and 60 and label !~ '^\s|\s$'),
  base_url text check (base_url is null or app.is_ai_base_url(base_url)),
  api_key_ciphertext text not null check (
    length(api_key_ciphertext) <= 2048
    and api_key_ciphertext ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  key_last4 text not null check (key_last4 ~ '^[^[:space:][:cntrl:]]{1,4}$'),
  models_available text[],
  validated_at timestamptz,
  validation_error text check (validation_error in ('invalid_key', 'unreachable', 'blocked')),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  unique (organization_id, label),
  unique (id, organization_id),
  check ((provider = 'custom') = (base_url is not null))
);
create trigger zz_guard_immutable_keys
  before update on app.org_platform_ai_credentials
  for each row execute function app.guard_immutable_keys('id', 'organization_id', 'provider');
create trigger org_platform_ai_credentials_touch
  before update on app.org_platform_ai_credentials
  for each row execute function app.touch_updated_at();
alter table app.org_platform_ai_credentials enable row level security;
revoke all on table app.org_platform_ai_credentials
  from public, anon, authenticated, service_role;

create table app.org_platform_ai_choices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Nulo = padrão da IA incluída na clínica.
  point text check (point is null or app.ai_point_module(point) is not null),
  credential_id uuid not null,
  model text not null check (model ~ '^[A-Za-z0-9._:/-]{1,120}$'),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  unique nulls not distinct (organization_id, point),
  foreign key (credential_id, organization_id)
    references app.org_platform_ai_credentials (id, organization_id)
);
create trigger zz_guard_immutable_keys
  before update on app.org_platform_ai_choices
  for each row execute function app.guard_immutable_keys('id', 'organization_id', 'point');
create trigger org_platform_ai_choices_touch
  before update on app.org_platform_ai_choices
  for each row execute function app.touch_updated_at();
alter table app.org_platform_ai_choices enable row level security;
revoke all on table app.org_platform_ai_choices from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Candidatos de um uso (próprios e incluídos). Só as funções abaixo chamam.
-- ---------------------------------------------------------------------------
create function app.ai_candidates(p_org uuid, p_point text)
returns table (
  source text, origin text, credential_id uuid, provider text, model text, enabled boolean,
  validated boolean, base_url text, api_key_ciphertext text
)
language sql
stable
set search_path = ''
as $$
  select 'own', k.origin, c.id, c.provider, k.model, c.enabled, c.validated_at is not null,
         c.base_url, s.api_key_ciphertext
    from (select 'point' as origin, m.credential_id, m.model
            from public.ai_point_models m
           where m.organization_id = p_org and m.point = p_point
          union all
          select 'default', d.credential_id, d.model
            from public.ai_org_model_default d
           where d.organization_id = p_org) k
    join public.ai_credentials c on c.id = k.credential_id and c.organization_id = p_org
    left join app.ai_credential_secrets s
      on s.credential_id = c.id and s.organization_id = c.organization_id
  union all
  select 'included', case when k.point is null then 'default' else 'point' end, c.id, c.provider,
         k.model, c.enabled, c.validated_at is not null, c.base_url, c.api_key_ciphertext
    from app.org_platform_ai_choices k
    join app.org_platform_ai_credentials c
      on c.id = k.credential_id and c.organization_id = k.organization_id
   where k.organization_id = p_org and (k.point is null or k.point = p_point)
$$;
revoke all on function app.ai_candidates(uuid, text)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Escritas da clínica
-- ---------------------------------------------------------------------------
-- p_id nulo = chave nova. p_ciphertext nulo mantém a chave; exigido em chave nova e quando o
-- endereço muda (a chave guardada nunca segue para um endereço que quem a digitou não viu).
-- O provedor de uma chave existente não muda.
create function public.save_ai_credential(
  p_org uuid,
  p_id uuid,
  p_label text,
  p_provider text,
  p_ciphertext text,
  p_last4 text,
  p_base_url text,
  p_terms_ack boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := p_id;
  v_url text;
begin
  if not app.is_clinic_admin(p_org) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_config:' || p_org::text, 0));

  if p_id is null then
    if not coalesce(p_terms_ack, false) then
      raise exception using errcode = '22023', message = 'terms_required';
    end if;
    if p_ciphertext is null then
      raise exception using errcode = '22023', message = 'key_required';
    end if;
  else
    select c.base_url into v_url
      from public.ai_credentials c where c.id = p_id and c.organization_id = p_org;
    if not found then
      raise exception using errcode = '22023', message = 'credential_not_found';
    end if;
    if p_ciphertext is null and v_url is distinct from p_base_url then
      raise exception using errcode = '22023', message = 'key_required';
    end if;
  end if;
  if exists (select 1 from public.ai_credentials c
              where c.organization_id = p_org and c.label = p_label
                and c.id is distinct from p_id) then
    raise exception using errcode = '23505', message = 'label_taken';
  end if;

  if p_id is null then
    insert into public.ai_credentials
      (organization_id, label, provider, base_url, key_last4, key_updated_at, terms_ack_at,
       terms_ack_by)
    values (p_org, p_label, p_provider, p_base_url, p_last4, now(), now(), auth.uid())
    returning id into v_id;
  elsif p_ciphertext is null then
    update public.ai_credentials c set label = p_label
     where c.id = p_id and c.organization_id = p_org;
    return p_id;
  else
    update public.ai_credentials c
       set label = p_label, base_url = p_base_url, key_last4 = p_last4, key_updated_at = now(),
           models_available = null, validated_at = null, validation_error = null
     where c.id = p_id and c.organization_id = p_org;
  end if;

  insert into app.ai_credential_secrets (credential_id, organization_id, api_key_ciphertext)
  values (v_id, p_org, p_ciphertext)
  on conflict (credential_id) do update
    set api_key_ciphertext = excluded.api_key_ciphertext;
  return v_id;
end;
$$;
revoke all on function public.save_ai_credential(uuid, uuid, text, text, text, text, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function
  public.save_ai_credential(uuid, uuid, text, text, text, text, text, boolean) to authenticated;

-- Onde cada chave própria é usada: 'default' e os ids dos usos.
create function public.ai_credential_uses(p_org uuid)
returns table (credential_id uuid, use text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_clinic_admin(p_org) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return query
    select m.credential_id, m.point from public.ai_point_models m where m.organization_id = p_org
    union all
    select d.credential_id, 'default' from public.ai_org_model_default d
     where d.organization_id = p_org;
end;
$$;
revoke all on function public.ai_credential_uses(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_credential_uses(uuid) to authenticated;

create function public.set_ai_credential_enabled(p_org uuid, p_id uuid, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uses text;
begin
  if not app.is_clinic_admin(p_org) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_config:' || p_org::text, 0));

  if not p_enabled then
    select string_agg(u.use, ',') into v_uses
      from public.ai_credential_uses(p_org) u where u.credential_id = p_id;
    if v_uses is not null then
      raise exception using errcode = 'P0L40', message = 'credential_in_use', detail = v_uses;
    end if;
  end if;
  update public.ai_credentials c set enabled = p_enabled
   where c.id = p_id and c.organization_id = p_org;
  if not found then
    raise exception using errcode = '22023', message = 'credential_not_found';
  end if;
end;
$$;
revoke all on function public.set_ai_credential_enabled(uuid, uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.set_ai_credential_enabled(uuid, uuid, boolean) to authenticated;

create function public.delete_ai_credential(p_org uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uses text;
begin
  if not app.is_clinic_admin(p_org) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_config:' || p_org::text, 0));

  select string_agg(u.use, ',') into v_uses
    from public.ai_credential_uses(p_org) u where u.credential_id = p_id;
  if v_uses is not null then
    raise exception using errcode = 'P0L40', message = 'credential_in_use', detail = v_uses;
  end if;
  delete from public.ai_credentials c where c.id = p_id and c.organization_id = p_org;
  if not found then
    raise exception using errcode = '22023', message = 'credential_not_found';
  end if;
end;
$$;
revoke all on function public.delete_ai_credential(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.delete_ai_credential(uuid, uuid) to authenticated;

-- Teste que falha tira a validação; a lista de modelos anterior fica.
create function public.record_ai_credential_test(
  p_org uuid, p_id uuid, p_status text, p_models text[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_clinic_admin(p_org) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  update public.ai_credentials c
     set validated_at = case when p_status = 'ok' then now() end,
         validation_error = nullif(p_status, 'ok'),
         models_available = case when p_status = 'ok' then p_models else c.models_available end
   where c.id = p_id and c.organization_id = p_org;
  if not found then
    raise exception using errcode = '22023', message = 'credential_not_found';
  end if;
end;
$$;
revoke all on function public.record_ai_credential_test(uuid, uuid, text, text[])
  from public, anon, authenticated, service_role;
grant execute on function public.record_ai_credential_test(uuid, uuid, text, text[])
  to authenticated;

create function public.set_ai_own_keys_first(p_org uuid, p_value boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_clinic_admin(p_org) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  update public.organizations o set ai_own_keys_first = p_value where o.id = p_org;
end;
$$;
revoke all on function public.set_ai_own_keys_first(uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.set_ai_own_keys_first(uuid, boolean) to authenticated;

-- p_credential nulo remove o padrão.
create function public.set_ai_default_model(p_org uuid, p_credential uuid, p_model text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enabled boolean;
begin
  if not app.has_permission(p_org, 'ai_channels.agents_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_config:' || p_org::text, 0));

  if p_credential is null then
    delete from public.ai_org_model_default d where d.organization_id = p_org;
    return;
  end if;
  select c.enabled into v_enabled
    from public.ai_credentials c where c.id = p_credential and c.organization_id = p_org;
  if not found then
    raise exception using errcode = '22023', message = 'credential_not_found';
  end if;
  if not v_enabled then
    raise exception using errcode = 'P0L41', message = 'credential_disabled';
  end if;

  insert into public.ai_org_model_default (organization_id, credential_id, model, updated_by)
  values (p_org, p_credential, p_model, auth.uid())
  on conflict (organization_id) do update
    set credential_id = excluded.credential_id, model = excluded.model,
        updated_by = excluded.updated_by;
end;
$$;
revoke all on function public.set_ai_default_model(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_ai_default_model(uuid, uuid, text) to authenticated;

create function public.set_ai_point_model(
  p_org uuid, p_point text, p_credential uuid, p_model text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enabled boolean;
  v_provider text;
begin
  if not app.has_permission(p_org, 'ai_channels.agents_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_config:' || p_org::text, 0));

  if not app.has_module(p_org, app.ai_point_module(p_point)) then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  select c.enabled, c.provider into v_enabled, v_provider
    from public.ai_credentials c where c.id = p_credential and c.organization_id = p_org;
  if not found then
    raise exception using errcode = '22023', message = 'credential_not_found';
  end if;
  if not v_enabled then
    raise exception using errcode = 'P0L41', message = 'credential_disabled';
  end if;
  if not app.ai_provider_serves(p_point, v_provider) then
    raise exception using errcode = '22023', message = 'provider_not_supported';
  end if;

  insert into public.ai_point_models
    (organization_id, point, provider, model, credential_id, updated_by)
  values (p_org, p_point, v_provider, p_model, p_credential, auth.uid())
  on conflict (organization_id, point) do update
    set provider = excluded.provider, model = excluded.model,
        credential_id = excluded.credential_id, updated_by = excluded.updated_by;
end;
$$;
revoke all on function public.set_ai_point_model(uuid, text, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_ai_point_model(uuid, text, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Leituras de tela (quem vê agentes): sem final de chave, endereço nem cifrado
-- ---------------------------------------------------------------------------
create function public.ai_point_overview(p_org uuid)
returns table (
  point text, module_on boolean, source text, origin text, credential_id uuid, provider text,
  model text, enabled boolean, validated boolean, own_keys_first boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.has_permission(p_org, 'ai_channels.agents_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return query
    select p.name, app.has_module(p_org, app.ai_point_module(p.name)), c.source, c.origin,
           c.credential_id, c.provider, c.model, c.enabled, c.validated, o.ai_own_keys_first
      from unnest(array['agent_turn', 'agent_preview', 'followup_turn', 'conversation_classify',
                        'memory_summarize', 'kb_index', 'kb_search', 'audio_transcribe',
                        'image_describe', 'improve_judge', 'improve_distill', 'assistant',
                        'records_draft', 'records_transcribe']) with ordinality as p(name, ord)
      join public.organizations o on o.id = p_org
      left join lateral app.ai_candidates(p_org, p.name) c on true
     order by p.ord, c.source, c.origin;
end;
$$;
revoke all on function public.ai_point_overview(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_point_overview(uuid) to authenticated;

create function public.ai_selectable_credentials(p_org uuid)
returns table (
  id uuid, label text, provider text, models_available text[], enabled boolean, validated boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.has_permission(p_org, 'ai_channels.agents_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return query
    select c.id, c.label, c.provider, c.models_available, c.enabled, c.validated_at is not null
      from public.ai_credentials c
     where c.organization_id = p_org
     order by c.label;
end;
$$;
revoke all on function public.ai_selectable_credentials(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_selectable_credentials(uuid) to authenticated;

create function public.ai_included_overview(p_org uuid)
returns table (
  provider text, model text, ready boolean, allowance_usd_cents bigint, own_keys_first boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.has_permission(p_org, 'ai_channels.agents_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return query
    select c.provider, k.model, coalesce(c.enabled and c.validated_at is not null, false),
           o.ai_monthly_allowance_cents::bigint, o.ai_own_keys_first
      from public.organizations o
      left join app.org_platform_ai_choices k on k.organization_id = o.id and k.point is null
      left join app.org_platform_ai_credentials c
        on c.id = k.credential_id and c.organization_id = k.organization_id
     where o.id = p_org;
end;
$$;
revoke all on function public.ai_included_overview(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_included_overview(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Servidor do app: texto cifrado e candidatos da chamada. Só service_role.
-- ---------------------------------------------------------------------------
create function public.ai_credential_secret(p_org uuid, p_id uuid)
returns table (api_key_ciphertext text, base_url text, provider text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  return query
    select s.api_key_ciphertext, c.base_url, c.provider
      from public.ai_credentials c
      join app.ai_credential_secrets s
        on s.credential_id = c.id and s.organization_id = c.organization_id
     where c.organization_id = p_org and c.id = p_id;
end;
$$;
revoke all on function public.ai_credential_secret(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_credential_secret(uuid, uuid) to service_role;

create function public.platform_ai_credential_secret(p_org uuid, p_id uuid)
returns table (api_key_ciphertext text, base_url text, provider text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  return query
    select c.api_key_ciphertext, c.base_url, c.provider
      from app.org_platform_ai_credentials c
     where c.organization_id = p_org and c.id = p_id;
end;
$$;
revoke all on function public.platform_ai_credential_secret(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_ai_credential_secret(uuid, uuid) to service_role;

-- O cifrado só sai de chave ativa e validada.
create function public.ai_config_for_call(p_org uuid, p_point text)
returns table (
  status text, source text, origin text, credential_id uuid, provider text, model text,
  base_url text, api_key_ciphertext text, enabled boolean, validated boolean, module_key text,
  allowance_usd_cents bigint, own_keys_first boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_module text := app.ai_point_module(p_point);
  v_allowance bigint;
  v_own_first boolean;
  v_block text;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  if v_module is null then
    raise exception using errcode = '22023', message = 'invalid_point';
  end if;

  select o.ai_monthly_allowance_cents, o.ai_own_keys_first into v_allowance, v_own_first
    from public.organizations o
   where o.id = p_org and o.status in ('trial', 'active');
  if not found then
    v_block := 'org_inactive';
  elsif not exists (select 1 from public.org_modules om
                     where om.organization_id = p_org and om.module_key = v_module
                       and om.enabled) then
    v_block := 'module_off';
  end if;

  if v_block is null then
    return query
      select 'ok', c.source, c.origin, c.credential_id, c.provider, c.model,
             case when c.enabled and c.validated then c.base_url end,
             case when c.enabled and c.validated then c.api_key_ciphertext end,
             c.enabled, c.validated, v_module, v_allowance, v_own_first
        from app.ai_candidates(p_org, p_point) c;
    if found then
      return;
    end if;
    v_block := 'not_configured';
  end if;

  return query select v_block, null::text, null::text, null::uuid, null::text, null::text,
    null::text, null::text, null::boolean, null::boolean, v_module, v_allowance, v_own_first;
end;
$$;
revoke all on function public.ai_config_for_call(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_config_for_call(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- Plataforma (administrador com MFA). A leitura nunca devolve o texto cifrado. O esquema app
-- não tem gatilho de registro: cada escrita chama app.log_event, na clínica e sem segredo.
-- ---------------------------------------------------------------------------
create function public.platform_save_ai_credential(
  p_org uuid,
  p_id uuid,
  p_label text,
  p_provider text,
  p_ciphertext text,
  p_last4 text,
  p_base_url text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_url text;
  v_exists boolean;
begin
  perform app.require_platform_admin();
  perform pg_advisory_xact_lock(hashtextextended('ai_config:' || p_org::text, 0));

  select c.organization_id, c.base_url into v_owner, v_url
    from app.org_platform_ai_credentials c where c.id = p_id;
  v_exists := found;
  if v_exists and v_owner is distinct from p_org then
    raise exception using errcode = '22023', message = 'credential_not_found';
  end if;
  if p_ciphertext is null and (not v_exists or v_url is distinct from p_base_url) then
    raise exception using errcode = '22023', message = 'key_required';
  end if;
  if exists (select 1 from app.org_platform_ai_credentials c
              where c.organization_id = p_org and c.label = p_label and c.id <> p_id) then
    raise exception using errcode = '23505', message = 'label_taken';
  end if;

  if not v_exists then
    insert into app.org_platform_ai_credentials
      (id, organization_id, provider, label, base_url, api_key_ciphertext, key_last4, updated_by)
    values (p_id, p_org, p_provider, p_label, p_base_url, p_ciphertext, p_last4, auth.uid());
  elsif p_ciphertext is null then
    update app.org_platform_ai_credentials c set label = p_label, updated_by = auth.uid()
     where c.id = p_id and c.organization_id = p_org;
  else
    update app.org_platform_ai_credentials c
       set label = p_label, base_url = p_base_url, api_key_ciphertext = p_ciphertext,
           key_last4 = p_last4, models_available = null, validated_at = null,
           validation_error = null, updated_by = auth.uid()
     where c.id = p_id and c.organization_id = p_org;
  end if;

  perform app.log_event(
    p_org, case when v_exists then 'update' else 'insert' end, 'app.org_platform_ai_credentials',
    p_id::text, null,
    -- O registro é lido pela clínica: nome e endereço da chave incluída não entram.
    jsonb_build_object('provider', p_provider, 'key_changed', p_ciphertext is not null),
    null
  );
  return p_id;
end;
$$;
revoke all on function public.platform_save_ai_credential(uuid, uuid, text, text, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function
  public.platform_save_ai_credential(uuid, uuid, text, text, text, text, text) to authenticated;

create function public.platform_set_ai_credential_enabled(p_org uuid, p_id uuid, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uses text;
begin
  perform app.require_platform_admin();
  perform pg_advisory_xact_lock(hashtextextended('ai_config:' || p_org::text, 0));

  if not p_enabled then
    select string_agg(coalesce(k.point, 'default'), ',') into v_uses
      from app.org_platform_ai_choices k
     where k.organization_id = p_org and k.credential_id = p_id;
    if v_uses is not null then
      raise exception using errcode = 'P0L40', message = 'credential_in_use', detail = v_uses;
    end if;
  end if;
  update app.org_platform_ai_credentials c set enabled = p_enabled, updated_by = auth.uid()
   where c.id = p_id and c.organization_id = p_org;
  if not found then
    raise exception using errcode = '22023', message = 'credential_not_found';
  end if;
  perform app.log_event(
    p_org, 'update', 'app.org_platform_ai_credentials', p_id::text, null,
    jsonb_build_object('enabled', p_enabled), null
  );
end;
$$;
revoke all on function public.platform_set_ai_credential_enabled(uuid, uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_set_ai_credential_enabled(uuid, uuid, boolean)
  to authenticated;

create function public.platform_delete_ai_credential(p_org uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uses text;
begin
  perform app.require_platform_admin();
  perform pg_advisory_xact_lock(hashtextextended('ai_config:' || p_org::text, 0));

  select string_agg(coalesce(k.point, 'default'), ',') into v_uses
    from app.org_platform_ai_choices k
   where k.organization_id = p_org and k.credential_id = p_id;
  if v_uses is not null then
    raise exception using errcode = 'P0L40', message = 'credential_in_use', detail = v_uses;
  end if;
  delete from app.org_platform_ai_credentials c where c.id = p_id and c.organization_id = p_org;
  if not found then
    raise exception using errcode = '22023', message = 'credential_not_found';
  end if;
  perform app.log_event(
    p_org, 'delete', 'app.org_platform_ai_credentials', p_id::text, null, '{}'::jsonb, null
  );
end;
$$;
revoke all on function public.platform_delete_ai_credential(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_delete_ai_credential(uuid, uuid) to authenticated;

create function public.platform_record_ai_test(
  p_org uuid, p_id uuid, p_status text, p_models text[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  update app.org_platform_ai_credentials c
     set validated_at = case when p_status = 'ok' then now() end,
         validation_error = nullif(p_status, 'ok'),
         models_available = case when p_status = 'ok' then p_models else c.models_available end
   where c.id = p_id and c.organization_id = p_org;
  if not found then
    raise exception using errcode = '22023', message = 'credential_not_found';
  end if;
  perform app.log_event(
    p_org, 'update', 'app.org_platform_ai_credentials', p_id::text, null,
    jsonb_build_object('test', p_status), null
  );
end;
$$;
revoke all on function public.platform_record_ai_test(uuid, uuid, text, text[])
  from public, anon, authenticated, service_role;
grant execute on function public.platform_record_ai_test(uuid, uuid, text, text[])
  to authenticated;

-- p_point nulo = padrão; p_credential nulo remove.
create function public.platform_set_ai_choice(
  p_org uuid, p_point text, p_credential uuid, p_model text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enabled boolean;
  v_provider text;
begin
  perform app.require_platform_admin();
  perform pg_advisory_xact_lock(hashtextextended('ai_config:' || p_org::text, 0));

  if p_credential is null then
    delete from app.org_platform_ai_choices k
     where k.organization_id = p_org and k.point is not distinct from p_point;
    if not found then
      return;
    end if;
  else
    select c.enabled, c.provider into v_enabled, v_provider
      from app.org_platform_ai_credentials c
     where c.id = p_credential and c.organization_id = p_org;
    if not found then
      raise exception using errcode = '22023', message = 'credential_not_found';
    end if;
    if not v_enabled then
      raise exception using errcode = 'P0L41', message = 'credential_disabled';
    end if;
    if not app.ai_provider_serves(p_point, v_provider) then
      raise exception using errcode = '22023', message = 'provider_not_supported';
    end if;
    insert into app.org_platform_ai_choices
      (organization_id, point, credential_id, model, updated_by)
    values (p_org, p_point, p_credential, p_model, auth.uid())
    on conflict (organization_id, point) do update
      set credential_id = excluded.credential_id, model = excluded.model,
          updated_by = excluded.updated_by;
  end if;
  perform app.log_event(
    p_org, case when p_credential is null then 'delete' else 'update' end,
    'app.org_platform_ai_choices', coalesce(p_point, 'default'), null,
    jsonb_build_object('credential_id', p_credential, 'model', p_model), null
  );
end;
$$;
revoke all on function public.platform_set_ai_choice(uuid, text, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_set_ai_choice(uuid, text, uuid, text) to authenticated;

create function public.platform_ai_credentials_of(p_org uuid)
returns table (
  id uuid, label text, provider text, base_url text, key_last4 text, enabled boolean,
  validated_at timestamptz, validation_error text, models_available text[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return query
    select c.id, c.label, c.provider, c.base_url, c.key_last4, c.enabled, c.validated_at,
           c.validation_error, c.models_available
      from app.org_platform_ai_credentials c
     where c.organization_id = p_org
     order by c.label;
end;
$$;
revoke all on function public.platform_ai_credentials_of(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_ai_credentials_of(uuid) to authenticated;

create function public.platform_ai_choices_of(p_org uuid)
returns table (point text, credential_id uuid, model text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return query
    select k.point, k.credential_id, k.model
      from app.org_platform_ai_choices k
     where k.organization_id = p_org
     order by k.point nulls first;
end;
$$;
revoke all on function public.platform_ai_choices_of(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_ai_choices_of(uuid) to authenticated;

create function public.platform_ai_clinics()
returns table (
  organization_id uuid, name text, provider text, model text, validated boolean,
  allowance_usd_cents bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return query
    select o.id, o.name::text, c.provider, k.model,
           case when c.id is not null then c.validated_at is not null end,
           o.ai_monthly_allowance_cents::bigint
      from public.organizations o
      left join app.org_platform_ai_choices k on k.organization_id = o.id and k.point is null
      left join app.org_platform_ai_credentials c
        on c.id = k.credential_id and c.organization_id = k.organization_id
     order by o.name;
end;
$$;
revoke all on function public.platform_ai_clinics()
  from public, anon, authenticated, service_role;
grant execute on function public.platform_ai_clinics() to authenticated;
