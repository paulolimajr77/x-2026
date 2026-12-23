-- Tarefa 2.13 (PR C): consulta obrigatória ao material e camadas de segurança que custam.
--  - ai_agent_versions.knowledge_required (porte da chave consultar_base_sempre do Deskcomm): ligada de
--    fábrica; só faz efeito quando o agente tem material marcado no modo busca (decisão 7).
--  - org_guardrail_layers (porte): o que a clínica ligou ou desligou. Sem linha vale o padrão do código.
--    Em `public` (e não `app`) para ter o registro de auditoria.
--  - agent_knowledge_evidence: busca por TEXTO nos trechos ativos (recuperar-evidencias).
--  - Pontos de IA novos: promise_semantic e jailbreak_detect.

alter table public.ai_agent_versions
  add column knowledge_required boolean not null default true;
comment on column public.ai_agent_versions.knowledge_required is
  'O código consulta o material antes de o modelo responder (só com material marcado no modo busca).';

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
     'knowledge_required', 'typing_indicator', 'split_max_messages', 'reply_rest_ms', 'audio_transcription_enabled',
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
          knowledge_threshold, knowledge_required, typing_indicator, split_max_messages, reply_rest_ms,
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
          v.knowledge_required, v.typing_indicator, v.split_max_messages, v.reply_rest_ms, v.audio_transcription_enabled,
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
-- Camadas de segurança da clínica
-- ---------------------------------------------------------------------------
create table public.org_guardrail_layers (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Vocabulário aberto no banco (como no Deskcomm); quem grava é set_guardrail_layer.
  layer text not null check (char_length(layer) between 1 and 60),
  enabled boolean not null,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (organization_id, layer)
);
create trigger zz_guard_immutable_keys
  before update on public.org_guardrail_layers
  for each row execute function app.guard_immutable_keys('organization_id', 'layer');
select app.enable_audit('public.org_guardrail_layers');
revoke all on table public.org_guardrail_layers from public, anon, authenticated, service_role;
grant select on table public.org_guardrail_layers to authenticated;
alter table public.org_guardrail_layers enable row level security;
create policy org_guardrail_layers_select on public.org_guardrail_layers
  for select to authenticated
  using (organization_id in (select app.orgs_with_permission('ai_channels.agents_view')));

-- Só o administrador que publica o agente: a camada muda o que sai ao paciente e o gasto de IA.
create function public.set_guardrail_layer(p_org uuid, p_layer text, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not (app.is_clinic_admin(p_org)
             and app.has_permission(p_org, 'ai_channels.agents_publish')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if p_enabled is null
     or p_layer is null
     or p_layer not in ('promessa_semantica', 'jailbreak', 'estilo:sem_travessao_longo') then
    raise exception using errcode = '22023', message = 'invalid_layer';
  end if;
  insert into public.org_guardrail_layers as l (organization_id, layer, enabled, updated_by)
  values (p_org, p_layer, p_enabled, auth.uid())
  on conflict (organization_id, layer) do update
    set enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now()
    where l.enabled is distinct from excluded.enabled;
end;
$$;
revoke all on function public.set_guardrail_layer(uuid, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.set_guardrail_layer(uuid, text, boolean) to authenticated;

-- O que o turno lê. A clínica sai da linha do job.
create function public.agent_turn_guardrails(p_job_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_job record;
begin
  select * into v_job from app.agent_turn_job(p_job_id);
  return coalesce((select jsonb_object_agg(l.layer, l.enabled)
                     from public.org_guardrail_layers l
                    where l.organization_id = v_job.org), '{}');
end;
$$;
revoke all on function public.agent_turn_guardrails(bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.agent_turn_guardrails(bigint) to service_role;

-- ---------------------------------------------------------------------------
-- Evidência por texto (porte de recuperar-evidencias): trechos da versão ativa que falam do que a IA
-- está para afirmar. p_source_ids nulo = todos os materiais da clínica; vazio = nenhum.
-- ---------------------------------------------------------------------------
create function public.agent_knowledge_evidence(p_job_id bigint, p_source_ids uuid[], p_query text)
returns table (chunk_id uuid, source_id uuid, source_name text, content text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_job record;
  v_query tsquery := websearch_to_tsquery('portuguese', left(coalesce(p_query, ''), 2000));
begin
  select * into v_job from app.agent_turn_job(p_job_id);
  return query
    select c.id, s.id, s.name, c.content
      from app.knowledge_chunks c
      join public.knowledge_sources s
        on s.id = c.source_id and s.organization_id = c.organization_id
      join app.knowledge_versions v
        on v.id = c.version_id and v.organization_id = c.organization_id
     where c.organization_id = v_job.org
       and s.archived_at is null
       and c.version_id = s.active_version_id
       and v.status = 'ready'
       and (p_source_ids is null or s.id = any (p_source_ids))
       and to_tsvector('portuguese', c.content) @@ v_query
     order by ts_rank(to_tsvector('portuguese', c.content), v_query) desc, c.id
     limit 5;
end;
$$;
revoke all on function public.agent_knowledge_evidence(bigint, uuid[], text)
  from public, anon, authenticated, service_role;
grant execute on function public.agent_knowledge_evidence(bigint, uuid[], text) to service_role;

-- ---------------------------------------------------------------------------
-- Pontos de IA novos (espelham lib/ai/points.ts)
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
                     'image_describe', 'improve_judge', 'improve_distill',
                     'promise_semantic', 'jailbreak_detect') then 'ai_agent'
    when p_point = 'assistant' then 'internal_assistant'
    when p_point in ('records_draft', 'records_transcribe') then 'ai_records'
  end
$$;

create or replace function public.ai_point_overview(p_org uuid)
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
                        'records_draft', 'records_transcribe', 'promise_semantic',
                        'jailbreak_detect']) with ordinality as p(name, ord)
      join public.organizations o on o.id = p_org
      left join lateral app.ai_candidates(p_org, p.name) c on true
     order by p.ord, c.source, c.origin;
end;
$$;
revoke all on function public.ai_point_overview(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ai_point_overview(uuid) to authenticated;
