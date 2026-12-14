-- Tarefa 2.9 (porte do DeskcommCRM): agentes de IA, versões e canais de cada versão.
--
--  - authenticated só LÊ; quem grava são as funções abaixo (permissão e depois módulo).
--  - Versão que saiu do rascunho é imutável. A comparação é pela linha inteira menos o ciclo de
--    vida, para coluna nova já nascer protegida.
--  - A chave do agente não tem FK: só a versão PUBLICADA de agente não arquivado a prende
--    (ai_credential_uses); versão antiga não impede excluir a chave.
--  - Publicar se enfileira com excluir/desativar chave (pg_advisory_xact_lock 'ai_config:<clínica>').

-- ---------------------------------------------------------------------------
-- Tabelas
-- ---------------------------------------------------------------------------
create table public.ai_agents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  purpose text not null default 'other'
    check (purpose in ('reception', 'confirmation', 'finance', 'support', 'other')),
  priority integer not null default 0,
  operation_mode text not null default 'automatic'
    check (operation_mode in ('automatic', 'assisted')),
  paused_at timestamptz,
  archived_at timestamptz,
  published_version_id uuid,
  created_at timestamptz not null default now(),
  -- Sem FK: sobrevive à exclusão do usuário.
  created_by uuid,
  updated_at timestamptz not null default now(),
  unique (id, organization_id),
  constraint ai_agents_name_unique unique (organization_id, name)
);

create table public.ai_agent_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  agent_id uuid not null,
  version_number integer not null check (version_number > 0),
  status text not null default 'draft'
    check (status in ('draft', 'published', 'superseded', 'archived')),
  display_name text not null check (length(display_name) between 1 and 60),
  system_prompt text not null check (length(system_prompt) between 10 and 8000),
  -- Os três nulos = o modelo do uso "Responder o paciente". Sem FK (ver topo).
  credential_id uuid,
  provider text,
  model text,
  tool_ids text[] not null default '{}',
  trigger_config jsonb not null default '{}',
  max_steps integer not null default 10 check (max_steps between 1 and 25),
  token_budget integer not null default 50000 check (token_budget between 1000 and 500000),
  cost_budget_micros bigint not null default 500000 check (cost_budget_micros > 0),
  history_message_window integer not null default 20
    check (history_message_window between 0 and 200),
  history_token_window integer not null default 8000
    check (history_token_window between 0 and 50000),
  handoff_keywords text[] not null default '{}',
  handoff_tool_enabled boolean not null default true,
  handoff_legal_enabled boolean not null default true,
  image_vision_enabled boolean not null default true,
  split_messages boolean not null default false,
  split_max_chars integer not null default 600 check (split_max_chars between 80 and 4000),
  inbound_debounce_ms integer check (inbound_debounce_ms between 0 and 60000),
  reply_min_interval_ms integer check (reply_min_interval_ms between 0 and 600000),
  note text check (length(note) <= 200),
  published_at timestamptz,
  published_by uuid,
  superseded_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  check (num_nulls(credential_id, provider, model) in (0, 3)),
  unique (organization_id, agent_id, version_number),
  unique (id, organization_id, agent_id),
  unique (organization_id, id),
  foreign key (agent_id, organization_id)
    references public.ai_agents (id, organization_id) on delete cascade
);

-- O ponteiro nunca aponta versão de outro agente nem de outra clínica.
alter table public.ai_agents
  add constraint ai_agents_published_version_fkey
  foreign key (published_version_id, organization_id, id)
  references public.ai_agent_versions (id, organization_id, agent_id);

create table public.ai_agent_version_channels (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  agent_version_id uuid not null,
  channel_id uuid not null,
  created_at timestamptz not null default now(),
  unique (agent_version_id, channel_id),
  foreign key (organization_id, agent_version_id)
    references public.ai_agent_versions (organization_id, id) on delete cascade,
  foreign key (channel_id, organization_id) references public.channels (id, organization_id)
);
create index ai_agent_version_channels_channel_idx
  on public.ai_agent_version_channels (channel_id, organization_id);

comment on table public.ai_agents is
  'Agente de IA da clínica. O que está no ar é a versão apontada por published_version_id.';
comment on table public.ai_agent_versions is
  'Versão do agente. Só o rascunho muda; publicada e aposentada são imutáveis.';
comment on table public.ai_agent_version_channels is 'Canais em que cada versão atende.';

-- ---------------------------------------------------------------------------
-- Gatilhos
-- ---------------------------------------------------------------------------
create function app.ai_agent_version_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_cycle constant text[] := array[
    'status', 'published_at', 'published_by', 'superseded_at', 'updated_at', 'note'];
begin
  if old.status <> 'draft' and to_jsonb(new) - v_cycle is distinct from to_jsonb(old) - v_cycle then
    raise exception using errcode = 'P0001', message = 'version_immutable';
  end if;
  return new;
end;
$$;
revoke all on function app.ai_agent_version_immutable()
  from public, anon, authenticated, service_role;

-- Exclusão em cascata passa: a versão já não existe.
create function app.ai_agent_version_channels_immutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.ai_agent_versions v
     where v.id in (case when tg_op <> 'INSERT' then old.agent_version_id end,
                    case when tg_op <> 'DELETE' then new.agent_version_id end)
       and v.status <> 'draft'
  ) then
    raise exception using errcode = 'P0001', message = 'version_immutable';
  end if;
  return coalesce(new, old);
end;
$$;
revoke all on function app.ai_agent_version_channels_immutable()
  from public, anon, authenticated, service_role;

create trigger ai_agent_versions_immutable
  before update on public.ai_agent_versions
  for each row execute function app.ai_agent_version_immutable();
create trigger ai_agent_version_channels_immutable
  before insert or update or delete on public.ai_agent_version_channels
  for each row execute function app.ai_agent_version_channels_immutable();

create trigger zz_guard_immutable_keys
  before update on public.ai_agents
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'created_at', 'created_by');
create trigger zz_guard_immutable_keys
  before update on public.ai_agent_versions
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'agent_id', 'version_number', 'created_at', 'created_by');
create trigger zz_guard_immutable_keys
  before update on public.ai_agent_version_channels
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'agent_version_id', 'created_at');

create trigger ai_agents_touch
  before update on public.ai_agents
  for each row execute function app.touch_updated_at();
create trigger ai_agent_versions_touch
  before update on public.ai_agent_versions
  for each row execute function app.touch_updated_at();

select app.enable_audit('public.ai_agents');
select app.enable_audit('public.ai_agent_versions');
select app.enable_audit('public.ai_agent_version_channels');

-- ---------------------------------------------------------------------------
-- Privilégios e RLS
-- ---------------------------------------------------------------------------
revoke all on table public.ai_agents, public.ai_agent_versions, public.ai_agent_version_channels
  from public, anon, authenticated, service_role;
grant select on table public.ai_agents, public.ai_agent_versions, public.ai_agent_version_channels
  to authenticated, service_role;

alter table public.ai_agents enable row level security;
alter table public.ai_agent_versions enable row level security;
alter table public.ai_agent_version_channels enable row level security;

create policy ai_agents_select on public.ai_agents
  for select to authenticated
  using (app.has_permission(organization_id, 'ai_channels.agents_view')
         and app.has_module(organization_id, 'ai_agent'));
create policy ai_agent_versions_select on public.ai_agent_versions
  for select to authenticated
  using (app.has_permission(organization_id, 'ai_channels.agents_view')
         and app.has_module(organization_id, 'ai_agent'));
create policy ai_agent_version_channels_select on public.ai_agent_version_channels
  for select to authenticated
  using (app.has_permission(organization_id, 'ai_channels.agents_view')
         and app.has_module(organization_id, 'ai_agent'));

-- ---------------------------------------------------------------------------
-- Internas (só as funções de tela chamam)
-- ---------------------------------------------------------------------------
-- O agente da clínica, não arquivado, com a linha travada.
create function app.ai_agent_lock(p_org uuid, p_agent uuid)
returns public.ai_agents
language plpgsql
set search_path = ''
as $$
declare
  v_agent public.ai_agents;
begin
  select * into v_agent from public.ai_agents g
   where g.id = p_agent and g.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'agent_not_found';
  end if;
  if v_agent.archived_at is not null then
    raise exception using errcode = 'P0001', message = 'agent_archived';
  end if;
  return v_agent;
end;
$$;
revoke all on function app.ai_agent_lock(uuid, uuid)
  from public, anon, authenticated, service_role;

-- Rascunho anterior à versão no ar foi superado por ela (mesma régua de versoes-da-tela.ts).
create function app.ai_agent_version_stale(p_agent uuid, p_number integer)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.ai_agents g
      join public.ai_agent_versions v on v.id = g.published_version_id
     where g.id = p_agent and p_number < v.version_number
  )
$$;
revoke all on function app.ai_agent_version_stale(uuid, integer)
  from public, anon, authenticated, service_role;

-- Rascunho novo com o conteúdo e os canais de p_source, no agente p_agent.
create function app.ai_agent_version_clone(p_source uuid, p_agent uuid, p_number integer)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v public.ai_agent_versions;
begin
  select * into v from public.ai_agent_versions s where s.id = p_source;
  v.id := gen_random_uuid();
  v.agent_id := p_agent;
  v.version_number := p_number;
  v.status := 'draft';
  v.note := null;
  v.published_at := null;
  v.published_by := null;
  v.superseded_at := null;
  v.created_at := now();
  v.created_by := auth.uid();
  v.updated_at := now();
  insert into public.ai_agent_versions select v.*;
  insert into public.ai_agent_version_channels (organization_id, agent_version_id, channel_id)
  select c.organization_id, v.id, c.channel_id
    from public.ai_agent_version_channels c
   where c.agent_version_id = p_source;
  return v.id;
end;
$$;
revoke all on function app.ai_agent_version_clone(uuid, uuid, integer)
  from public, anon, authenticated, service_role;

-- As regras de publicar (publicar e voltar). Quem chama já travou a clínica e o agente.
create function app.ai_agent_publish(p_org uuid, p_agent uuid, p_version uuid, p_note text)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v public.ai_agent_versions;
  v_key public.ai_credentials;
  v_previous uuid;
  v_channels bigint;
  v_connected bigint;
begin
  select * into v from public.ai_agent_versions s
   where s.id = p_version and s.agent_id = p_agent and s.organization_id = p_org;
  if not found then
    raise exception using errcode = 'P0001', message = 'version_not_found';
  end if;
  if v.status not in ('draft', 'superseded')
     or (v.status = 'draft' and app.ai_agent_version_stale(p_agent, v.version_number)) then
    raise exception using errcode = 'P0001', message = 'version_invalid_state';
  end if;

  if v.credential_id is null then
    if not exists (select 1 from app.ai_candidates(p_org, 'agent_turn') c
                    where c.enabled and c.validated) then
      raise exception using errcode = 'P0001', message = 'credential_missing';
    end if;
  else
    select * into v_key from public.ai_credentials c
     where c.id = v.credential_id and c.organization_id = p_org;
    if not found then
      raise exception using errcode = 'P0001', message = 'credential_not_found';
    end if;
    if not v_key.enabled then
      raise exception using errcode = 'P0001', message = 'credential_inactive';
    end if;
    if v_key.validated_at is null then
      raise exception using errcode = 'P0001', message = 'credential_not_validated';
    end if;
    if v_key.provider <> v.provider then
      raise exception using errcode = 'P0001', message = 'credential_provider_mismatch';
    end if;
    -- Provedor sem catálogo aceita qualquer modelo.
    if exists (select 1 from app.ai_model_catalog m where m.provider = v.provider)
       and not exists (select 1 from app.ai_model_catalog m
                        where m.provider = v.provider and m.model_id = v.model
                          and m.deprecated_at is null) then
      raise exception using errcode = 'P0001', message = 'model_not_found';
    end if;
  end if;

  select count(*), count(*) filter (where ch.status = 'connected')
    into v_channels, v_connected
    from public.ai_agent_version_channels vc
    join public.channels ch on ch.id = vc.channel_id and ch.organization_id = vc.organization_id
   where vc.agent_version_id = p_version;
  if v_channels = 0 then
    raise exception using errcode = 'P0001', message = 'channel_session_not_found';
  end if;
  if v_connected = 0 then
    raise exception using errcode = 'P0001', message = 'channel_session_offline';
  end if;

  select g.published_version_id into v_previous from public.ai_agents g where g.id = p_agent;
  update public.ai_agent_versions s set status = 'superseded', superseded_at = now()
   where s.id = v_previous;
  update public.ai_agent_versions s
     set status = 'published', published_at = now(), published_by = auth.uid(), note = p_note,
         superseded_at = null
   where s.id = p_version;
  update public.ai_agents g set published_version_id = p_version where g.id = p_agent;
  return v_previous;
end;
$$;
revoke all on function app.ai_agent_publish(uuid, uuid, uuid, text)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Funções de tela
-- ---------------------------------------------------------------------------
create function public.create_ai_agent(
  p_org uuid, p_name text, p_purpose text, p_display_name text, p_system_prompt text,
  p_tool_ids text[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_agent uuid;
begin
  if not app.has_permission(p_org, 'ai_channels.agents_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  insert into public.ai_agents (organization_id, name, purpose, created_by)
  values (p_org, p_name, coalesce(p_purpose, 'other'), auth.uid())
  returning id into v_agent;
  insert into public.ai_agent_versions
    (organization_id, agent_id, version_number, display_name, system_prompt, tool_ids, created_by)
  values (p_org, v_agent, 1, p_display_name, p_system_prompt, coalesce(p_tool_ids, '{}'),
          auth.uid());
  return v_agent;
end;
$$;

-- p_version nula = rascunho novo a partir da publicada (ou da mais nova). Em p_config, chave
-- ausente mantém, null grava null e chave que não é de conteúdo é ignorada.
-- Sem p_version: cria o rascunho a partir da publicada. p_channels nulo não mexe nos canais.
create function public.save_ai_agent_draft(
  p_org uuid, p_agent uuid, p_version uuid default null, p_config jsonb default null,
  p_channels uuid[] default null, p_seen timestamptz default null
)
returns table (version_id uuid, version_number integer)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_agent public.ai_agents;
  v public.ai_agent_versions;
  v_config jsonb;
  v_id uuid := p_version;
begin
  if not app.has_permission(p_org, 'ai_channels.agents_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  v_agent := app.ai_agent_lock(p_org, p_agent);

  select coalesce(jsonb_object_agg(e.key, e.value), '{}') into v_config
    from jsonb_each(coalesce(p_config, '{}')) e
   where e.key = any (array[
     'display_name', 'system_prompt', 'credential_id', 'provider', 'model', 'tool_ids',
     'trigger_config', 'max_steps', 'token_budget', 'cost_budget_micros',
     'history_message_window', 'history_token_window', 'handoff_keywords',
     'handoff_tool_enabled', 'handoff_legal_enabled', 'image_vision_enabled', 'split_messages',
     'split_max_chars', 'inbound_debounce_ms', 'reply_min_interval_ms']);

  if v_config ->> 'credential_id' is not null and not exists (
    select 1 from public.ai_credentials c
     where c.id = (v_config ->> 'credential_id')::uuid and c.organization_id = p_org
  ) then
    raise exception using errcode = 'P0001', message = 'credential_not_found';
  end if;
  if exists (select 1 from unnest(p_channels) as wanted(id)
              where not exists (select 1 from public.channels ch
                                 where ch.id = wanted.id and ch.organization_id = p_org)) then
    raise exception using errcode = 'P0001', message = 'channel_session_not_found';
  end if;

  if v_id is null then
    -- A tela não viu rascunho; se outra pessoa criou um, o dela não pode virar órfão.
    if exists (select 1 from public.ai_agent_versions s
                where s.agent_id = p_agent and s.status = 'draft'
                  and not app.ai_agent_version_stale(p_agent, s.version_number)) then
      raise exception using errcode = 'P0001', message = 'version_changed';
    end if;
    v_id := app.ai_agent_version_clone(
      (select s.id from public.ai_agent_versions s
        where s.agent_id = p_agent
        order by coalesce(s.id = v_agent.published_version_id, false) desc, s.version_number desc
        limit 1),
      p_agent,
      (select max(s.version_number) + 1 from public.ai_agent_versions s where s.agent_id = p_agent));
  end if;

  select * into v from public.ai_agent_versions s
   where s.id = v_id and s.agent_id = p_agent and s.status = 'draft'
     and not app.ai_agent_version_stale(p_agent, s.version_number);
  if not found then
    raise exception using errcode = 'P0001', message = 'version_invalid_state';
  end if;
  if p_version is not null and p_seen is not null and v.updated_at is distinct from p_seen then
    raise exception using errcode = 'P0001', message = 'version_changed';
  end if;
  v := jsonb_populate_record(v, v_config);
  update public.ai_agent_versions s
     set (display_name, system_prompt, credential_id, provider, model, tool_ids, trigger_config,
          max_steps, token_budget, cost_budget_micros, history_message_window,
          history_token_window, handoff_keywords, handoff_tool_enabled, handoff_legal_enabled,
          image_vision_enabled, split_messages, split_max_chars, inbound_debounce_ms,
          reply_min_interval_ms)
       = (v.display_name, v.system_prompt, v.credential_id, v.provider, v.model, v.tool_ids,
          v.trigger_config, v.max_steps, v.token_budget, v.cost_budget_micros,
          v.history_message_window, v.history_token_window, v.handoff_keywords,
          v.handoff_tool_enabled, v.handoff_legal_enabled, v.image_vision_enabled,
          v.split_messages, v.split_max_chars, v.inbound_debounce_ms, v.reply_min_interval_ms)
   where s.id = v_id;

  if p_channels is not null then
    delete from public.ai_agent_version_channels c where c.agent_version_id = v_id;
    insert into public.ai_agent_version_channels (organization_id, agent_version_id, channel_id)
    select distinct p_org, v_id, wanted.id from unnest(p_channels) as wanted(id);
  end if;

  return query select v.id, v.version_number;
end;
$$;

create function public.publish_ai_agent_version(
  p_org uuid, p_agent uuid, p_version uuid, p_note text, p_seen timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.has_permission(p_org, 'ai_channels.agents_publish') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_config:' || p_org::text, 0));
  perform app.ai_agent_lock(p_org, p_agent);
  if p_seen is not null and exists (
    select 1 from public.ai_agent_versions s
     where s.id = p_version and s.agent_id = p_agent and s.updated_at is distinct from p_seen
  ) then
    raise exception using errcode = 'P0001', message = 'version_changed';
  end if;
  return app.ai_agent_publish(p_org, p_agent, p_version, p_note);
end;
$$;

-- Voltar: copia a versão num rascunho novo e publica. Falhou, nada fica.
create function public.revert_ai_agent_version(
  p_org uuid, p_agent uuid, p_version uuid, p_note text
)
returns table (version_id uuid, version_number integer)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_id uuid;
  v_number integer;
begin
  if not app.has_permission(p_org, 'ai_channels.agents_publish') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_config:' || p_org::text, 0));
  perform app.ai_agent_lock(p_org, p_agent);
  if not exists (select 1 from public.ai_agent_versions s
                  where s.id = p_version and s.agent_id = p_agent) then
    raise exception using errcode = 'P0001', message = 'version_not_found';
  end if;
  select max(s.version_number) + 1 into v_number
    from public.ai_agent_versions s where s.agent_id = p_agent;
  v_id := app.ai_agent_version_clone(p_version, p_agent, v_number);
  perform app.ai_agent_publish(p_org, p_agent, v_id, p_note);
  return query select v_id, v_number;
end;
$$;

-- Copia o rascunho mais novo que a publicada; sem ele, a publicada; sem ela, a mais nova.
create function public.duplicate_ai_agent(p_org uuid, p_agent uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_agent public.ai_agents;
  v_live integer;
  v_copy uuid;
begin
  if not app.has_permission(p_org, 'ai_channels.agents_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  v_agent := app.ai_agent_lock(p_org, p_agent);
  select s.version_number into v_live
    from public.ai_agent_versions s where s.id = v_agent.published_version_id;
  insert into public.ai_agents
    (organization_id, name, purpose, priority, operation_mode, created_by)
  values (p_org, p_name, v_agent.purpose, v_agent.priority, v_agent.operation_mode, auth.uid())
  returning id into v_copy;
  perform app.ai_agent_version_clone(
    (select s.id from public.ai_agent_versions s
      where s.agent_id = p_agent
      order by (s.status = 'draft' and s.version_number > coalesce(v_live, 0)) desc,
               coalesce(s.id = v_agent.published_version_id, false) desc, s.version_number desc
      limit 1),
    v_copy, 1);
  return v_copy;
end;
$$;

-- Nulo = não mexe. Arquivado não volta.
create function public.update_ai_agent(
  p_org uuid, p_agent uuid, p_name text default null, p_mode text default null,
  p_paused boolean default null, p_archived boolean default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.has_permission(p_org, 'ai_channels.agents_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  perform app.ai_agent_lock(p_org, p_agent);
  update public.ai_agents g
     set name = coalesce(p_name, g.name),
         operation_mode = coalesce(p_mode, g.operation_mode),
         paused_at = case when p_paused is null then g.paused_at
                          when p_paused then now() end,
         archived_at = case when p_archived then now() else g.archived_at end
   where g.id = p_agent;
end;
$$;

-- O Supabase concede execute a service_role por padrão: revogado junto.
revoke all on function public.create_ai_agent(uuid, text, text, text, text, text[])
  from public, anon, authenticated, service_role;
revoke all on function public.save_ai_agent_draft(uuid, uuid, uuid, jsonb, uuid[], timestamptz)
  from public, anon, authenticated, service_role;
revoke all on function public.publish_ai_agent_version(uuid, uuid, uuid, text, timestamptz)
  from public, anon, authenticated, service_role;
revoke all on function public.revert_ai_agent_version(uuid, uuid, uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function public.duplicate_ai_agent(uuid, uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function public.update_ai_agent(uuid, uuid, text, text, boolean, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.create_ai_agent(uuid, text, text, text, text, text[])
  to authenticated;
grant execute on function public.save_ai_agent_draft(uuid, uuid, uuid, jsonb, uuid[], timestamptz)
  to authenticated;
grant execute on function public.publish_ai_agent_version(uuid, uuid, uuid, text, timestamptz)
  to authenticated;
grant execute on function public.revert_ai_agent_version(uuid, uuid, uuid, text)
  to authenticated;
grant execute on function public.duplicate_ai_agent(uuid, uuid, text) to authenticated;
grant execute on function public.update_ai_agent(uuid, uuid, text, text, boolean, boolean)
  to authenticated;

-- Nome e estado dos números, para quem vê agentes mas não opera canais (a RLS de channels não
-- o deixa ler a tabela, e ela tem telefone e configuração).
create function public.ai_agent_channels(p_org uuid)
returns table (id uuid, name text, status text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.has_permission(p_org, 'ai_channels.agents_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  return query
    select c.id, c.name, c.status from public.channels c
     where c.organization_id = p_org order by c.name;
end;
$$;
revoke all on function public.ai_agent_channels(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_agent_channels(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Chave em uso: passa a contar a versão publicada de agente não arquivado ('agent').
-- ---------------------------------------------------------------------------
create or replace function public.ai_credential_uses(p_org uuid)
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
     where d.organization_id = p_org
    union all
    select distinct v.credential_id, 'agent'
      from public.ai_agents g
      join public.ai_agent_versions v
        on v.id = g.published_version_id and v.organization_id = g.organization_id
     where g.organization_id = p_org and g.archived_at is null and v.credential_id is not null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Candidato do agente para o resolvedor (lib/ai/resolve.ts): colunas do ai_config_for_call.
-- ---------------------------------------------------------------------------
create function public.ai_agent_candidate(p_org uuid, p_agent uuid)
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
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  return query
    select 'ok', 'own', 'agent', c.id, c.provider, v.model,
           case when c.enabled and c.validated_at is not null then c.base_url end,
           case when c.enabled and c.validated_at is not null then s.api_key_ciphertext end,
           c.enabled, c.validated_at is not null, om.module_key,
           o.ai_monthly_allowance_cents::bigint, o.ai_own_keys_first
      from public.ai_agents g
      join public.organizations o on o.id = g.organization_id and o.status in ('trial', 'active')
      join public.org_modules om
        on om.organization_id = g.organization_id and om.module_key = 'ai_agent' and om.enabled
      join public.ai_agent_versions v
        on v.id = g.published_version_id and v.organization_id = g.organization_id
      join public.ai_credentials c
        on c.id = v.credential_id and c.organization_id = g.organization_id
      left join app.ai_credential_secrets s
        on s.credential_id = c.id and s.organization_id = c.organization_id
     where g.organization_id = p_org and g.id = p_agent and g.archived_at is null;
end;
$$;
revoke all on function public.ai_agent_candidate(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_agent_candidate(uuid, uuid) to service_role;
