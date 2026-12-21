-- Tarefa 2.13 (PR A): travas antes de enviar (porte do before-send do DeskcommCRM).
--  - app.before_send_traces: uma linha por trava avaliada em cada tentativa de envio da IA
--    (porte da tabela de mesmo nome do Deskcomm). Sem o corpo da mensagem; só acréscimo.
--  - conversation_events ganha o tipo 'ai_veto' ("a IA não enviou"): trava, e o texto barrado (só
--    quem vê a conversa lê; o fio da caixa devolve em event_detail).
--  - agent_send_gate_context: o que as travas leem NO INSTANTE DO ENVIO (a tela e o início do
--    turno podem estar velhos: o paciente pediu para sair, a equipe assumiu).
--  - agent_pause_for_reply_cap: o teto de respostas pausa a IA e avisa uma só vez.
--  - Apresentação de fábrica (transparência exigida na UE): texto versionado e imutável, ponteiro
--    por clínica, semeado em pt-BR e pt-PT para toda clínica (existente e nova).

-- ---------------------------------------------------------------------------
-- Rastro das travas
-- ---------------------------------------------------------------------------
alter table app.agent_turn_traces
  add constraint agent_turn_traces_job_org_key unique (job_id, organization_id);

create table app.before_send_traces (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  job_id bigint not null,
  conversation_id uuid not null,
  attempt integer not null check (attempt between 1 and 100),
  position integer not null check (position between 1 and 60),
  gate text not null check (char_length(gate) between 1 and 60),
  verdict text not null check (verdict in ('pass', 'veto', 'skipped')),
  code text check (char_length(code) <= 60),
  chain_version integer not null check (chain_version >= 1),
  created_at timestamptz not null default now(),
  -- Repetir o job ou a tentativa não grava o rastro em dobro.
  unique (job_id, attempt, position),
  foreign key (job_id, organization_id)
    references app.agent_turn_traces (job_id, organization_id) on delete cascade,
  foreign key (conversation_id, organization_id)
    references public.conversations (id, organization_id) on delete cascade
);
create index before_send_traces_conversation_idx
  on app.before_send_traces (organization_id, conversation_id, created_at desc);

create trigger zz_guard_immutable_keys
  before update on app.before_send_traces
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'job_id', 'conversation_id', 'attempt', 'position', 'gate',
    'verdict', 'code', 'chain_version', 'created_at');

-- Só acréscimo: ninguém altera nem apaga por fora (o prazo do traço do turno apaga por cascata).
revoke all on table app.before_send_traces from public, anon, authenticated, service_role;
grant select on table app.before_send_traces to authenticated;
alter table app.before_send_traces enable row level security;
create policy before_send_traces_select on app.before_send_traces for select to authenticated
  using (organization_id in (select app.orgs_with_permission('ai_channels.conversations_view')));

-- A linha "a IA não enviou" no fio da conversa.
alter table public.conversation_events drop constraint conversation_events_kind_check;
alter table public.conversation_events add constraint conversation_events_kind_check
  check (kind in ('claimed', 'transferred', 'released', 'ai_paused', 'ai_resumed', 'closed',
                  'reopened', 'ai_handoff', 'ai_veto'));
alter table public.conversation_events
  add column gate text check (char_length(gate) between 1 and 60),
  add column blocked_text text check (char_length(blocked_text) <= 4000);
-- O texto barrado pode citar dado do paciente: nunca vai para o registro de atividades (como o
-- texto das mensagens), só para o fio de quem vê a conversa.
insert into app.audit_redacted_columns (column_name) values ('blocked_text')
  on conflict do nothing;

create function public.agent_record_gate_trace(
  p_job_id bigint, p_attempt integer, p_chain_version integer, p_entries jsonb,
  p_blocked_text text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job record;
  v_inserted integer;
  v_gate text;
begin
  select * into v_job from app.agent_turn_job(p_job_id);
  if p_entries is null or jsonb_typeof(p_entries) <> 'array'
     or jsonb_array_length(p_entries) not between 1 and 60 then
    raise exception using errcode = '22023', message = 'invalid_entries';
  end if;
  insert into app.before_send_traces
    (organization_id, job_id, conversation_id, attempt, position, gate, verdict, code,
     chain_version)
  select v_job.org, p_job_id, v_job.conversation, p_attempt, e.ord::integer, e.value ->> 'gate',
         e.value ->> 'verdict', e.value ->> 'code', p_chain_version
    from jsonb_array_elements(p_entries) with ordinality as e(value, ord)
  on conflict (job_id, attempt, position) do nothing;
  get diagnostics v_inserted = row_count;
  -- Só a primeira gravação da tentativa abre a linha no fio.
  if v_inserted > 0 then
    select e.value ->> 'gate' into v_gate
      from jsonb_array_elements(p_entries) with ordinality as e(value, ord)
     where e.value ->> 'verdict' = 'veto' order by e.ord limit 1;
    if v_gate is not null then
      insert into public.conversation_events
        (organization_id, conversation_id, kind, gate, blocked_text)
      values (v_job.org, v_job.conversation, 'ai_veto', v_gate, left(p_blocked_text, 4000));
      -- A caixa relê a conversa quando ela muda (o Realtime não publica os eventos).
      update public.conversations c set updated_at = now()
       where c.id = v_job.conversation and c.organization_id = v_job.org;
    end if;
  end if;
end;
$$;
revoke all on function public.agent_record_gate_trace(bigint, integer, integer, jsonb, text)
  from public, anon, authenticated, service_role;
grant execute on function public.agent_record_gate_trace(bigint, integer, integer, jsonb, text)
  to service_role;

-- O fio da caixa passa a trazer o detalhe do evento (a trava e o texto barrado).
drop function public.inbox_thread(uuid, uuid, timestamptz, integer);
create function public.inbox_thread(
  p_org uuid,
  p_conversation_id uuid,
  p_before timestamptz default null,
  p_limit integer default 50
)
returns table (
  id uuid, direction text, author_kind text, author_name text, message_text text,
  media_kind text, transcript text, status text, error_code text, created_at timestamptz,
  event_kind text, target_name text, citations jsonb, event_detail jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not exists (select 1 from public.conversations v
                  where v.id = p_conversation_id and v.organization_id = p_org) then
    raise exception using errcode = '22023', message = 'conversation_not_found';
  end if;
  return query
    select t.* from (
      select m.id, m.direction, m.author_kind,
             coalesce(nullif(btrim(u.preferred_name), ''), u.full_name) as author_name,
             m.message_text, m.media_kind, m.media_meta ->> 'transcript' as transcript,
             m.status, m.error_code, m.created_at, null::text as event_kind,
             null::text as target_name,
             (select nullif(tr.citations, '[]'::jsonb) from app.agent_turn_traces tr
               where tr.id = m.agent_turn_id and tr.organization_id = m.organization_id
                 and tr.conversation_id = m.conversation_id) as citations,
             null::jsonb as event_detail
        from public.messages m
        left join public.user_profiles u on u.user_id = m.author_user_id
       where m.organization_id = p_org and m.conversation_id = p_conversation_id
         and m.status <> 'draft'
         and (p_before is null or m.created_at < p_before)
      union all
      select e.id, null, null, coalesce(nullif(btrim(a.preferred_name), ''), a.full_name),
             null, null, null, null, null, e.created_at, e.kind,
             coalesce(nullif(btrim(g.preferred_name), ''), g.full_name), null::jsonb,
             case when e.kind = 'ai_veto'
                  then jsonb_build_object('gate', e.gate, 'text', e.blocked_text) end
        from public.conversation_events e
        left join public.user_profiles a on a.user_id = e.actor_user_id
        left join public.user_profiles g on g.user_id = e.target_user_id
       where e.organization_id = p_org and e.conversation_id = p_conversation_id
         and (p_before is null or e.created_at < p_before)
    ) t
     order by t.created_at desc, t.id desc
     limit least(greatest(coalesce(p_limit, 50), 1), 50);
end;
$$;
revoke all on function public.inbox_thread(uuid, uuid, timestamptz, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.inbox_thread(uuid, uuid, timestamptz, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Apresentação de fábrica (transparência: a IA se apresenta na 1.ª mensagem ao contato)
-- ---------------------------------------------------------------------------
create table app.disclosure_template_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 500),
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (id, organization_id)
);
create table app.disclosure_template_pointers (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  version_id uuid not null,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  foreign key (version_id, organization_id)
    references app.disclosure_template_versions (id, organization_id)
);

-- Versão imutável: troca de texto = versão nova + ponteiro novo.
create function app.disclosure_version_immutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Exclusão da clínica em cascata passa: a clínica já não existe.
  if tg_op = 'DELETE'
     and not exists (select 1 from public.organizations o where o.id = old.organization_id) then
    return old;
  end if;
  raise exception using errcode = '42501', message = 'disclosure_version_immutable';
end;
$$;
revoke all on function app.disclosure_version_immutable()
  from public, anon, authenticated, service_role;
create trigger zz_disclosure_version_immutable
  before update or delete on app.disclosure_template_versions
  for each row execute function app.disclosure_version_immutable();
create trigger zz_guard_immutable_keys
  before update on app.disclosure_template_pointers
  for each row execute function app.guard_immutable_keys('organization_id');

-- Registro: as versões são o histórico (quem criou e quando) e nunca se alteram; o ponteiro guarda
-- quem trocou por último (o esquema app não aceita o gatilho de auditoria genérico).

revoke all on table app.disclosure_template_versions, app.disclosure_template_pointers
  from public, anon, authenticated, service_role;
grant select on table app.disclosure_template_versions, app.disclosure_template_pointers
  to authenticated;
alter table app.disclosure_template_versions enable row level security;
alter table app.disclosure_template_pointers enable row level security;
create policy disclosure_versions_select on app.disclosure_template_versions
  for select to authenticated
  using (organization_id in (select app.orgs_with_permission('ai_channels.agents_view')));
create policy disclosure_pointers_select on app.disclosure_template_pointers
  for select to authenticated
  using (organization_id in (select app.orgs_with_permission('ai_channels.agents_view')));

-- O texto de fábrica pela língua da clínica (UE: pt-PT; Brasil: pt-BR).
create function app.default_disclosure(p_locale text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_locale = 'pt-PT'
    then 'Olá! Sou o assistente virtual da clínica. Vou ajudá-lo por aqui e, se precisar, chamo um elemento da equipa.'
    else 'Olá! Sou o assistente virtual da clínica. Vou ajudar você por aqui e, se precisar, chamo uma pessoa da equipe.'
  end
$$;

create function app.seed_disclosure(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_version uuid;
begin
  if exists (select 1 from app.disclosure_template_pointers p where p.organization_id = p_org) then
    return;
  end if;
  insert into app.disclosure_template_versions (organization_id, body)
  select o.id, app.default_disclosure(o.locale) from public.organizations o where o.id = p_org
  returning id into v_version;
  insert into app.disclosure_template_pointers (organization_id, version_id)
  values (p_org, v_version);
end;
$$;
revoke all on function app.seed_disclosure(uuid) from public, anon, authenticated, service_role;

create function app.seed_disclosure_on_org()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform app.seed_disclosure(new.id);
  return new;
end;
$$;
revoke all on function app.seed_disclosure_on_org() from public, anon, authenticated, service_role;
create trigger zz_seed_disclosure after insert on public.organizations
  for each row execute function app.seed_disclosure_on_org();
-- Clínicas que já existem.
select app.seed_disclosure(o.id) from public.organizations o;

-- A tela lê e o administrador troca o texto (versão nova; o ponteiro vence o último).
create function public.disclosure_text(p_org uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.agents_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return (select v.body from app.disclosure_template_pointers p
            join app.disclosure_template_versions v
              on v.id = p.version_id and v.organization_id = p.organization_id
           where p.organization_id = p_org);
end;
$$;
revoke all on function public.disclosure_text(uuid) from public, anon, authenticated, service_role;
grant execute on function public.disclosure_text(uuid) to authenticated;

create function public.set_disclosure_text(p_org uuid, p_text text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_text text := btrim(coalesce(p_text, ''));
  v_version uuid;
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.agents_publish') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  -- Texto de transparência que o paciente lê: o mesmo portão de publicar o agente; mínimo de 10.
  if char_length(v_text) not between 10 and 500 then
    raise exception using errcode = '22023', message = 'invalid_text';
  end if;
  -- Texto igual ao que vale: não cria versão.
  if v_text = (select v.body from app.disclosure_template_pointers p
                 join app.disclosure_template_versions v
                   on v.id = p.version_id and v.organization_id = p.organization_id
                where p.organization_id = p_org) then
    return;
  end if;
  insert into app.disclosure_template_versions (organization_id, body, created_by)
  values (p_org, v_text, auth.uid()) returning id into v_version;
  insert into app.disclosure_template_pointers (organization_id, version_id, updated_by)
  values (p_org, v_version, auth.uid())
  on conflict (organization_id) do update
    set version_id = excluded.version_id, updated_by = excluded.updated_by, updated_at = now();
end;
$$;
revoke all on function public.set_disclosure_text(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_disclosure_text(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- O que as travas leem no instante do envio. Só o worker; a clínica sai da linha do job.
-- ---------------------------------------------------------------------------
create function public.agent_send_gate_context(p_job_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_job record;
  v_conv public.conversations;
  v_ct public.contacts;
  v_reason text;
begin
  select * into v_job from app.agent_turn_job(p_job_id);
  select * into v_conv from public.conversations c
   where c.id = v_job.conversation and c.organization_id = v_job.org;
  if not found then
    raise exception using errcode = '22023', message = 'conversation_not_found';
  end if;
  select * into v_ct from public.contacts c
   where c.id = v_conv.contact_id and c.organization_id = v_job.org;
  v_reason := case
    when v_ct.opt_out_ai_at is not null then 'contato_bloqueado'
    when v_ct.is_internal then 'contato_interno'
    when v_ct.only_human or v_conv.handoff_at is not null or v_conv.ai_paused_indefinitely
         or coalesce(v_conv.ai_paused_until > now(), false)
         or v_conv.assigned_user_id is not null then 'atendimento_com_humano'
  end;
  return jsonb_build_object(
    'stop', jsonb_build_object('optedOut', v_reason is not null, 'reason', v_reason),
    -- A proteção do número (repetição e ritmo) como o envio a lê.
    'protection', (select coalesce(c.config -> 'protection', '{}') from public.channels c
                    where c.id = v_conv.channel_id and c.organization_id = v_job.org),
    'lastInboundAt', (select max(m.created_at) from public.messages m
                       where m.organization_id = v_job.org and m.conversation_id = v_conv.id
                         and m.direction = 'in'),
    -- Respostas da IA nesta conversa, contadas no banco (inclui as bolhas já na fila deste turno).
    'agentReplies', coalesce((
      select jsonb_agg(jsonb_build_object('at', m.created_at) order by m.created_at desc, m.id desc)
        from public.messages m
       where m.organization_id = v_job.org and m.conversation_id = v_conv.id
         and m.author_kind = 'agent' and m.status not in ('draft', 'failed')
         and m.created_at > now() - interval '24 hours'
         and coalesce(m.idempotency_key, '') not like 'afterhours:%'), '[]'),
    -- Quadro do robô do outro lado: as últimas falas dos dois lados.
    'recentMessages', coalesce((
      select jsonb_agg(jsonb_build_object(
               'from', case x.author_kind when 'contact' then 'patient' when 'agent' then 'agent'
                                          when 'user' then 'team' else 'automation' end,
               'text', coalesce(x.message_text, ''), 'at', x.created_at)
             order by x.created_at, x.id)
        from (select m.id, m.author_kind, m.message_text, m.created_at
                from public.messages m
               where m.organization_id = v_job.org and m.conversation_id = v_conv.id
                 and m.status not in ('draft', 'failed')
               order by m.created_at desc, m.id desc limit 20) x), '[]'),
    -- Repetição: as últimas falas da IA no número, em todas as conversas.
    'channelTexts', coalesce((
      select jsonb_agg(x.message_text order by x.created_at desc)
        from (select m.message_text, m.created_at
                from public.messages m
                join public.conversations c
                  on c.id = m.conversation_id and c.organization_id = m.organization_id
               where m.organization_id = v_job.org and c.channel_id = v_conv.channel_id
                 and m.author_kind = 'agent' and m.status not in ('draft', 'failed')
                 and m.message_text is not null
                 and m.created_at > now() - interval '24 hours'
               order by m.created_at desc limit 50) x), '[]'),
    'disclosure', jsonb_build_object(
      'text', (select v.body from app.disclosure_template_pointers p
                 join app.disclosure_template_versions v
                   on v.id = p.version_id and v.organization_id = p.organization_id
                where p.organization_id = v_job.org),
      -- A 1.ª mensagem a este contato. A bolha já na fila deste mesmo turno conta: a apresentação
      -- abre a 1.ª bolha e a 2.ª não a repete. O aviso fora do horário não é apresentação.
      'isFirstOutbound', not exists (
        select 1 from public.messages m
          join public.conversations c
            on c.id = m.conversation_id and c.organization_id = m.organization_id
         where m.organization_id = v_job.org and c.contact_id = v_conv.contact_id
           and m.direction = 'out' and m.status not in ('draft', 'failed')
           and coalesce(m.idempotency_key, '') not like 'afterhours:%')));
end;
$$;
revoke all on function public.agent_send_gate_context(bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.agent_send_gate_context(bigint) to service_role;

-- O teto de respostas pausa a IA por reply_cap_pause_minutes e avisa a equipe uma só vez.
create function public.agent_pause_for_reply_cap(p_job_id bigint, p_minutes integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job record;
  v_conv public.conversations;
begin
  select * into v_job from app.agent_turn_job(p_job_id);
  select * into v_conv from public.conversations c
   where c.id = v_job.conversation and c.organization_id = v_job.org for update;
  if not found then
    raise exception using errcode = '22023', message = 'conversation_not_found';
  end if;
  if v_conv.ai_paused_indefinitely or coalesce(v_conv.ai_paused_until > now(), false) then
    return false;
  end if;
  update public.conversations c
     set ai_paused_until = now() + make_interval(mins => least(greatest(coalesce(p_minutes, 1), 1), 10080))
   where c.id = v_conv.id and c.organization_id = v_job.org;
  perform app.add_conversation_event(v_job.org, v_conv.id, 'ai_paused');
  return true;
end;
$$;
revoke all on function public.agent_pause_for_reply_cap(bigint, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.agent_pause_for_reply_cap(bigint, integer) to service_role;
