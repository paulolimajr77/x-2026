-- Tarefa 2.10a (porte do DeskcommCRM): configuração do agente, banco e validação.
--
--  - Colunas novas na VERSÃO do agente (o Deskcomm guarda parte delas em ai_agents.config, fora do
--    histórico; aqui tudo vai para a versão, então comparar e voltar da 2.9 cobrem tudo). Cada uma
--    nasce com o padrão de fábrica do Deskcomm (guardrails-schema.ts): as versões que já existem
--    ganham o padrão pelo próprio add column, sem passo manual e sem acionar o gatilho de
--    imutabilidade (add column com default não faz UPDATE de linha).
--  - Nenhuma coluna nova é lida por um motor ainda: quem lê cada uma está em lib/ai/agents/leitores.ts.
--  - As chaves do administrador (lei 5: dinheiro e cadastro) só mudam por set_agent_clinic_key.
--  - trigger_config: a FORMA é conferida num check (imutável); o dono dos canais de origem é
--    conferido ao gravar (um check que consulta tabela falharia ao publicar depois de o canal de
--    origem ser apagado).

-- ---------------------------------------------------------------------------
-- Validação (internas: só as funções de tela e o check chamam)
-- ---------------------------------------------------------------------------
create function app.ai_phrases_valid(p text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p is not null and cardinality(p) <= 20
     and not exists (select 1 from unnest(p) e where e is null or btrim(e) = '' or length(e) > 100)
$$;
revoke all on function app.ai_phrases_valid(text[]) from public, anon, authenticated, service_role;

-- Forma de trigger_config. {} vale (todos, 24 h). ignore_groups e ignore_self não existem aqui:
-- ficam sempre ligados; keyword_regex e as listas de funil não vêm do Deskcomm.
create function app.ai_trigger_config_valid(p jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    return false;
  end if;
  if exists (select 1 from jsonb_object_keys(p) k
              where k <> all (array['audience', 'origin_channel_ids', 'business_hours_only',
                                    'use_holidays', 'after_hours', 'after_hours_notice'])) then
    return false;
  end if;
  if p ? 'audience' and not (jsonb_typeof(p -> 'audience') = 'string'
                             and p ->> 'audience' in ('all', 'patients', 'unknown')) then
    return false;
  end if;
  if p ? 'business_hours_only' and jsonb_typeof(p -> 'business_hours_only') <> 'boolean' then
    return false;
  end if;
  if p ? 'use_holidays' and jsonb_typeof(p -> 'use_holidays') <> 'boolean' then
    return false;
  end if;
  if p ? 'after_hours' and not (jsonb_typeof(p -> 'after_hours') = 'string'
                                and p ->> 'after_hours' in ('notice', 'silent')) then
    return false;
  end if;
  if p ? 'after_hours_notice' and not (jsonb_typeof(p -> 'after_hours_notice') = 'string'
                                       and length(p ->> 'after_hours_notice') <= 500) then
    return false;
  end if;
  if p ? 'origin_channel_ids' and not (
       jsonb_typeof(p -> 'origin_channel_ids') = 'array'
       and jsonb_array_length(p -> 'origin_channel_ids') <= 50
       and not exists (
         select 1 from jsonb_array_elements(p -> 'origin_channel_ids') e
          where jsonb_typeof(e) <> 'string'
             or e #>> '{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')) then
    return false;
  end if;
  return true;
end;
$$;
revoke all on function app.ai_trigger_config_valid(jsonb) from public, anon, authenticated, service_role;

-- Os canais de origem de trigger_config (forma já conferida) são da clínica.
create function app.ai_trigger_config_channels_ok(p_org uuid, p jsonb)
returns boolean
language sql
stable
set search_path = ''
as $$
  select not exists (
    select 1 from jsonb_array_elements_text(coalesce(p -> 'origin_channel_ids', '[]')) e
     where not exists (select 1 from public.lead_channels l
                        where l.id = e::uuid and l.organization_id = p_org))
$$;
revoke all on function app.ai_trigger_config_channels_ok(uuid, jsonb)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Colunas novas da versão (faixas e padrões do desenho B7Config1–3 e do Deskcomm)
-- ---------------------------------------------------------------------------
alter table public.ai_agent_versions
  add column typing_indicator boolean not null default true,
  add column split_max_messages integer not null default 3
    check (split_max_messages between 1 and 5),
  add column reply_rest_ms integer not null default 0
    check (reply_rest_ms between 0 and 600000),
  add column audio_transcription_enabled boolean not null default true,
  add column handoff_sentiment_enabled boolean not null default true,
  add column handoff_notice text check (length(handoff_notice) <= 500),
  add column team_pause_minutes integer not null default 60
    check (team_pause_minutes between 5 and 1440),
  add column phone_commands_enabled boolean not null default false,
  add column auto_return_enabled boolean not null default false,
  add column resume_after_return boolean not null default true,
  add column ignored_phone_phrases text[] not null default '{}'
    check (app.ai_phrases_valid(ignored_phone_phrases)),
  add column send_intake_form boolean not null default true,
  add column send_intake_form_when text not null default 'first_visit'
    check (send_intake_form_when in ('first_visit', 'always')),
  add column send_payment_details boolean not null default false,
  add column send_payment_details_when text not null default 'first_visit'
    check (send_payment_details_when in ('first_visit', 'always')),
  -- Chaves do administrador: ligada exige quem e quando; desligada não tem nenhum dos dois.
  add column charge_on_booking boolean not null default false,
  add column charge_on_booking_by uuid,
  add column charge_on_booking_at timestamptz,
  add column register_dependent boolean not null default false,
  add column register_dependent_by uuid,
  add column register_dependent_at timestamptz,
  add column max_actions integer not null default 10 check (max_actions between 1 and 25),
  add column max_reply_chars integer not null default 800 check (max_reply_chars between 200 and 2000),
  add column reply_cap_count integer not null default 10 check (reply_cap_count between 3 and 50),
  add column reply_cap_minutes integer not null default 10 check (reply_cap_minutes between 1 and 1440),
  add column reply_cap_pause_minutes integer not null default 60
    check (reply_cap_pause_minutes between 5 and 1440),
  add column greeting text check (length(greeting) <= 300),
  add constraint ai_agent_versions_charge_key_who check (
    (charge_on_booking and charge_on_booking_by is not null and charge_on_booking_at is not null)
    or (not charge_on_booking and charge_on_booking_by is null and charge_on_booking_at is null)),
  add constraint ai_agent_versions_dependent_key_who check (
    (register_dependent and register_dependent_by is not null and register_dependent_at is not null)
    or (not register_dependent and register_dependent_by is null and register_dependent_at is null)),
  add constraint ai_agent_versions_trigger_config_valid check (app.ai_trigger_config_valid(trigger_config));

comment on column public.ai_agent_versions.charge_on_booking is
  'Chave do administrador (lei 5): lançar a cobrança do serviço ao marcar. Só set_agent_clinic_key muda.';
comment on column public.ai_agent_versions.register_dependent is
  'Chave do administrador (lei 5): cadastrar dependente e marcar. Só set_agent_clinic_key muda.';

-- ---------------------------------------------------------------------------
-- save_ai_agent_draft (2.9, corpo da 20261212001400) aceita os campos novos, valida trigger_config,
-- apara os textos e recusa as chaves do administrador.
-- ---------------------------------------------------------------------------
create or replace function public.save_ai_agent_draft(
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
  v_text text;
  v_key text;
begin
  if not app.has_permission(p_org, 'ai_channels.agents_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  -- As chaves do administrador (e o quem e quando delas) só mudam por set_agent_clinic_key.
  if coalesce(p_config, '{}') ?| array[
       'charge_on_booking', 'charge_on_booking_by', 'charge_on_booking_at',
       'register_dependent', 'register_dependent_by', 'register_dependent_at'] then
    raise exception using errcode = 'P0001', message = 'admin_key_forbidden';
  end if;
  v_agent := app.ai_agent_lock(p_org, p_agent);

  select coalesce(jsonb_object_agg(e.key, e.value), '{}') into v_config
    from jsonb_each(coalesce(p_config, '{}')) e
   where e.key = any (array[
     'display_name', 'system_prompt', 'credential_id', 'provider', 'model', 'tool_ids',
     'trigger_config', 'max_steps', 'token_budget', 'cost_budget_micros',
     'history_message_window', 'history_token_window', 'handoff_keywords',
     'handoff_tool_enabled', 'handoff_legal_enabled', 'image_vision_enabled', 'split_messages',
     'split_max_chars', 'inbound_debounce_ms', 'reply_min_interval_ms',
     'knowledge_scope', 'knowledge_source_ids', 'knowledge_mode', 'knowledge_threshold',
     'typing_indicator', 'split_max_messages', 'reply_rest_ms', 'audio_transcription_enabled',
     'handoff_sentiment_enabled', 'handoff_notice', 'team_pause_minutes', 'phone_commands_enabled',
     'auto_return_enabled', 'resume_after_return', 'ignored_phone_phrases', 'send_intake_form',
     'send_intake_form_when', 'send_payment_details', 'send_payment_details_when', 'max_actions',
     'max_reply_chars', 'reply_cap_count', 'reply_cap_minutes', 'reply_cap_pause_minutes',
     'greeting']);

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

  -- Materiais: só da clínica e não arquivados; lista nula ou que não é lista também é recusada.
  if v_config ? 'knowledge_source_ids' then
    if jsonb_typeof(v_config -> 'knowledge_source_ids') is distinct from 'array'
       or jsonb_array_length(v_config -> 'knowledge_source_ids') > 100
       or exists (
         select 1 from jsonb_array_elements(v_config -> 'knowledge_source_ids') w(id)
          where jsonb_typeof(w.id) is distinct from 'string'
             or w.id #>> '{}' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             or not exists (select 1 from public.knowledge_sources k
                             where k.id = (w.id #>> '{}')::uuid and k.organization_id = p_org
                               and k.archived_at is null)) then
      raise exception using errcode = 'P0001', message = 'invalid_source';
    end if;
    v_config := v_config || jsonb_build_object('knowledge_source_ids', (
      select coalesce(jsonb_agg(d.id order by d.n), '[]')
        from (select w.id, min(w.n) as n
                from jsonb_array_elements_text(v_config -> 'knowledge_source_ids')
                       with ordinality as w(id, n)
               group by w.id) d));
  end if;

  -- trigger_config: forma e dono dos canais de origem; aviso só com espaços some.
  if v_config ? 'trigger_config' then
    if not app.ai_trigger_config_valid(v_config -> 'trigger_config')
       or not app.ai_trigger_config_channels_ok(p_org, v_config -> 'trigger_config') then
      raise exception using errcode = 'P0001', message = 'invalid_trigger_config';
    end if;
    if v_config -> 'trigger_config' ? 'after_hours_notice' then
      v_text := nullif(btrim(v_config #>> '{trigger_config,after_hours_notice}'), '');
      v_config := jsonb_set(v_config, '{trigger_config}',
        case when v_text is null then (v_config -> 'trigger_config') - 'after_hours_notice'
             else (v_config -> 'trigger_config') || jsonb_build_object('after_hours_notice', v_text) end);
    end if;
  end if;
  -- Textos livres: sem as pontas em branco; só espaços vira nulo.
  foreach v_key in array array['handoff_notice', 'greeting'] loop
    if v_config ? v_key and jsonb_typeof(v_config -> v_key) = 'string' then
      v_config := v_config || jsonb_build_object(v_key, nullif(btrim(v_config ->> v_key), ''));
    end if;
  end loop;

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
          reply_min_interval_ms, knowledge_scope, knowledge_source_ids, knowledge_mode,
          knowledge_threshold, typing_indicator, split_max_messages, reply_rest_ms,
          audio_transcription_enabled, handoff_sentiment_enabled, handoff_notice,
          team_pause_minutes, phone_commands_enabled, auto_return_enabled, resume_after_return,
          ignored_phone_phrases, send_intake_form, send_intake_form_when, send_payment_details,
          send_payment_details_when, max_actions, max_reply_chars, reply_cap_count,
          reply_cap_minutes, reply_cap_pause_minutes, greeting)
       = (v.display_name, v.system_prompt, v.credential_id, v.provider, v.model, v.tool_ids,
          v.trigger_config, v.max_steps, v.token_budget, v.cost_budget_micros,
          v.history_message_window, v.history_token_window, v.handoff_keywords,
          v.handoff_tool_enabled, v.handoff_legal_enabled, v.image_vision_enabled,
          v.split_messages, v.split_max_chars, v.inbound_debounce_ms, v.reply_min_interval_ms,
          v.knowledge_scope, v.knowledge_source_ids, v.knowledge_mode, v.knowledge_threshold,
          v.typing_indicator, v.split_max_messages, v.reply_rest_ms, v.audio_transcription_enabled,
          v.handoff_sentiment_enabled, v.handoff_notice, v.team_pause_minutes,
          v.phone_commands_enabled, v.auto_return_enabled, v.resume_after_return,
          v.ignored_phone_phrases, v.send_intake_form, v.send_intake_form_when,
          v.send_payment_details, v.send_payment_details_when, v.max_actions, v.max_reply_chars,
          v.reply_cap_count, v.reply_cap_minutes, v.reply_cap_pause_minutes, v.greeting)
   where s.id = v_id;

  if p_channels is not null then
    delete from public.ai_agent_version_channels c where c.agent_version_id = v_id;
    insert into public.ai_agent_version_channels (organization_id, agent_version_id, channel_id)
    select distinct p_org, v_id, wanted.id from unnest(p_channels) as wanted(id);
  end if;

  return query select v.id, v.version_number;
end;
$$;
revoke all on function public.save_ai_agent_draft(uuid, uuid, uuid, jsonb, uuid[], timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.save_ai_agent_draft(uuid, uuid, uuid, jsonb, uuid[], timestamptz)
  to authenticated;

-- ---------------------------------------------------------------------------
-- duplicate_ai_agent (2.9): a cópia nasce com as chaves do administrador desligadas. O clone em si
-- (também usado por salvar rascunho e voltar) mantém tudo.
-- ---------------------------------------------------------------------------
create or replace function public.duplicate_ai_agent(p_org uuid, p_agent uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_agent public.ai_agents;
  v_live integer;
  v_copy uuid;
  v_version uuid;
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
  v_version := app.ai_agent_version_clone(
    (select s.id from public.ai_agent_versions s
      where s.agent_id = p_agent
      order by (s.status = 'draft' and s.version_number > coalesce(v_live, 0)) desc,
               coalesce(s.id = v_agent.published_version_id, false) desc, s.version_number desc
      limit 1),
    v_copy, 1);
  update public.ai_agent_versions s
     set charge_on_booking = false, charge_on_booking_by = null, charge_on_booking_at = null,
         register_dependent = false, register_dependent_by = null, register_dependent_at = null
   where s.id = v_version;
  return v_copy;
end;
$$;
revoke all on function public.duplicate_ai_agent(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.duplicate_ai_agent(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Chaves do administrador (lei 5). Administrador da clínica = o perfil protegido (is_clinic_admin,
-- tarefa 1.7) que também publica agentes. Grava no rascunho (cria se não houver, como o salvar);
-- ligar quem já está ligado não troca o quem e o quando; desligar limpa os dois.
-- ---------------------------------------------------------------------------
create function public.set_agent_clinic_key(p_org uuid, p_agent uuid, p_key text, p_on boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_agent public.ai_agents;
  v_id uuid;
begin
  if not (app.is_clinic_admin(p_org) and app.has_permission(p_org, 'ai_channels.agents_publish')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.has_module(p_org, 'ai_agent') then
    raise exception using errcode = '22023', message = 'module_off';
  end if;
  if p_key is null or p_on is null or p_key not in ('charge_on_booking', 'register_dependent') then
    raise exception using errcode = 'P0001', message = 'invalid_key';
  end if;
  v_agent := app.ai_agent_lock(p_org, p_agent);

  select s.id into v_id from public.ai_agent_versions s
   where s.agent_id = p_agent and s.status = 'draft'
     and not app.ai_agent_version_stale(p_agent, s.version_number)
   order by s.version_number desc limit 1;
  if v_id is null then
    v_id := app.ai_agent_version_clone(
      (select s.id from public.ai_agent_versions s
        where s.agent_id = p_agent
        order by coalesce(s.id = v_agent.published_version_id, false) desc, s.version_number desc
        limit 1),
      p_agent,
      (select max(s.version_number) + 1 from public.ai_agent_versions s where s.agent_id = p_agent));
  end if;

  if p_key = 'charge_on_booking' then
    update public.ai_agent_versions s
       set charge_on_booking = p_on,
           charge_on_booking_by = case when p_on then auth.uid() end,
           charge_on_booking_at = case when p_on then now() end
     where s.id = v_id and s.charge_on_booking is distinct from p_on;
  else
    update public.ai_agent_versions s
       set register_dependent = p_on,
           register_dependent_by = case when p_on then auth.uid() end,
           register_dependent_at = case when p_on then now() end
     where s.id = v_id and s.register_dependent is distinct from p_on;
  end if;
end;
$$;
revoke all on function public.set_agent_clinic_key(uuid, uuid, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.set_agent_clinic_key(uuid, uuid, text, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Prioridade do agente: "quando dois agentes servem, ganha o número menor" (o Deskcomm usa o maior).
-- update_ai_agent (2.9) não a mexe; sem esta função a tela da 2.10b não teria como gravá-la.
-- ---------------------------------------------------------------------------
create function public.set_ai_agent_priority(p_org uuid, p_agent uuid, p_priority integer)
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
  if p_priority is null or p_priority not between 0 and 1000 then
    raise exception using errcode = 'P0001', message = 'invalid_priority';
  end if;
  perform app.ai_agent_lock(p_org, p_agent);
  update public.ai_agents g set priority = p_priority
   where g.id = p_agent and g.priority is distinct from p_priority;
end;
$$;
revoke all on function public.set_ai_agent_priority(uuid, uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.set_ai_agent_priority(uuid, uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Candidatos do número, para o motor (2.11a): agentes da clínica, ativos, com versão publicada ligada
-- ao canal. Nada de público, horário ou etiqueta aqui: a escolha em TypeScript lê o trigger_config.
-- Pausado por último, depois a prioridade menor, depois o mais antigo.
-- ---------------------------------------------------------------------------
create function public.ai_agent_candidates_for_channel(p_org uuid, p_channel uuid)
returns table (agent_id uuid, version_id uuid, priority integer, paused boolean, trigger_config jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  return query
    select g.id, v.id, g.priority, g.paused_at is not null, v.trigger_config
      from public.ai_agents g
      join public.organizations o on o.id = g.organization_id and o.status in ('trial', 'active')
      join public.org_modules om
        on om.organization_id = g.organization_id and om.module_key = 'ai_agent' and om.enabled
      join public.ai_agent_versions v
        on v.id = g.published_version_id and v.organization_id = g.organization_id
      join public.ai_agent_version_channels c
        on c.agent_version_id = v.id and c.organization_id = g.organization_id
     where g.organization_id = p_org and g.archived_at is null and c.channel_id = p_channel
     order by g.paused_at is not null, g.priority asc, g.created_at asc, g.id;
end;
$$;
revoke all on function public.ai_agent_candidates_for_channel(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_agent_candidates_for_channel(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Voltar versão e publicar versão aposentada copiam as chaves do administrador da versão antiga.
-- Quem não é administrador não pode ligar, por esse caminho, uma chave que o ar não tem: o
-- administrador pode ter desligado depois. Rascunho preparado pelo administrador e voltar para uma
-- versão cuja chave já está ligada no ar passam. (publish_ai_agent_version e revert_ai_agent_version
-- da 2.9, com o acréscimo marcado.)
-- ---------------------------------------------------------------------------
create function app.ai_agent_admin_keys_ok(p_org uuid, p_agent uuid, p_version uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select app.is_clinic_admin(p_org) or not exists (
    select 1
      from public.ai_agent_versions t
      join public.ai_agents g on g.id = t.agent_id and g.organization_id = p_org
      left join public.ai_agent_versions l on l.id = g.published_version_id
     where t.id = p_version and t.agent_id = p_agent
       and ((t.charge_on_booking and not coalesce(l.charge_on_booking, false))
         or (t.register_dependent and not coalesce(l.register_dependent, false))))
$$;
revoke all on function app.ai_agent_admin_keys_ok(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

create or replace function public.publish_ai_agent_version(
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
  -- Acréscimo da 2.10a: versão aposentada (o rascunho vem do administrador ou da versão no ar).
  if exists (select 1 from public.ai_agent_versions s
              where s.id = p_version and s.agent_id = p_agent and s.status = 'superseded')
     and not app.ai_agent_admin_keys_ok(p_org, p_agent, p_version) then
    raise exception using errcode = 'P0001', message = 'admin_key_forbidden';
  end if;
  return app.ai_agent_publish(p_org, p_agent, p_version, p_note);
end;
$$;
revoke all on function public.publish_ai_agent_version(uuid, uuid, uuid, text, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.publish_ai_agent_version(uuid, uuid, uuid, text, timestamptz)
  to authenticated;

create or replace function public.revert_ai_agent_version(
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
  -- Acréscimo da 2.10a.
  if not app.ai_agent_admin_keys_ok(p_org, p_agent, p_version) then
    raise exception using errcode = 'P0001', message = 'admin_key_forbidden';
  end if;
  select max(s.version_number) + 1 into v_number
    from public.ai_agent_versions s where s.agent_id = p_agent;
  v_id := app.ai_agent_version_clone(p_version, p_agent, v_number);
  perform app.ai_agent_publish(p_org, p_agent, v_id, p_note);
  return query select v_id, v_number;
end;
$$;
revoke all on function public.revert_ai_agent_version(uuid, uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.revert_ai_agent_version(uuid, uuid, uuid, text) to authenticated;
