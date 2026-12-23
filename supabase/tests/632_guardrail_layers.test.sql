-- Tarefa 2.13 (PR C): consulta obrigatória na versão do agente, camadas de segurança da clínica,
-- evidência por texto e os dois pontos de IA novos. Tudo em begin/rollback (a632…/b632…).
begin;
select no_plan();

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a6320000-0000-4000-8000-00000000000a', 'Clínica A632', 'teste-632-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30),
  ('b6320000-0000-4000-8000-00000000000b', 'Clínica B632', 'teste-632-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-632-%';

-- 01 administra A (vê e publica agentes) · 02 administra B · 03 membro de A que só VÊ agentes
-- (não publica) · 04 membro de A sem permissão de IA.
insert into auth.users (id, email)
select ('63200000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste632.local'
  from unnest(array['01', '02', '03', '04', '05']) as n;
insert into public.roles (id, organization_id, name) values
  ('c6320000-0000-4000-8000-000000000001', 'a6320000-0000-4000-8000-00000000000a', 'Admin'),
  ('c6320000-0000-4000-8000-000000000002', 'b6320000-0000-4000-8000-00000000000b', 'Admin'),
  ('c6320000-0000-4000-8000-000000000003', 'a6320000-0000-4000-8000-00000000000a', 'Só vê agentes'),
  ('c6320000-0000-4000-8000-000000000004', 'a6320000-0000-4000-8000-00000000000a', 'Sem IA'),
  ('c6320000-0000-4000-8000-000000000005', 'a6320000-0000-4000-8000-00000000000a', 'Publica sem ser admin');
insert into public.role_permissions (role_id, organization_id, permission_key)
select r.id, r.organization_id, k
  from public.roles r
 cross join unnest(array['ai_channels.conversations_view', 'ai_channels.agents_view',
                         'ai_channels.agents_edit', 'ai_channels.agents_publish']) as k
 where r.id::text in ('c6320000-0000-4000-8000-000000000001',
                      'c6320000-0000-4000-8000-000000000002',
                      'c6320000-0000-4000-8000-000000000005');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('c6320000-0000-4000-8000-000000000003', 'a6320000-0000-4000-8000-00000000000a',
   'ai_channels.agents_view'),
  ('c6320000-0000-4000-8000-000000000004', 'a6320000-0000-4000-8000-00000000000a',
   'ai_channels.conversations_view');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select r.organization_id, ('63200000-0000-4000-8000-0000000000' || right(r.id::text, 2))::uuid,
       'administrative', 'active', r.id
  from public.roles r where r.id::text like 'c6320000%';
-- 01 e 02 administram de verdade (perfil protegido); 05 publica agentes sem ser administrador.
update public.memberships m
   set role_id = (select r.id from public.roles r
                   where r.organization_id = m.organization_id and r.is_protected)
 where m.user_id in ('63200000-0000-4000-8000-000000000001',
                     '63200000-0000-4000-8000-000000000002');

create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a6320000-0000-4000-8000-00000000000a'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b6320000-0000-4000-8000-00000000000b'::uuid $$;
create function pg_temp.cv(p text) returns uuid language sql immutable as $$
  select ('e6320000-0000-4000-8000-0000000000' || p)::uuid $$;
create function pg_temp.val(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  execute p_sql into v;
  return v;
exception when others then
  return 'ERRO ' || sqlstate || ': ' || sqlerrm;
end;
$$;
create function pg_temp.code(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;
create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '63200000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated',
    'aal', 'aal1')::text, true) $$;
grant execute on function pg_temp.a(), pg_temp.b(), pg_temp.cv(text), pg_temp.val(text),
  pg_temp.code(text) to authenticated, anon, service_role;


insert into public.org_modules (organization_id, module_key, enabled)
select id, 'ai_agent', true from public.organizations where slug like 'teste-632-%'
on conflict (organization_id, module_key) do update set enabled = true;

-- ---------------------------------------------------------------------------
-- Consulta obrigatória na versão do agente
-- ---------------------------------------------------------------------------
select col_default_is('public', 'ai_agent_versions', 'knowledge_required', 'true',
  'consultar o material nasce ligado');

select pg_temp.act_as('01');
set local role authenticated;
create temp table ag as
  select public.create_ai_agent(pg_temp.a(), 'Ana 632', 'reception', 'Ana', 'Atenda os pacientes da clínica com educação e clareza.',
    array['send_message', 'handoff_to_human']) as id;
reset role;
grant select on ag to authenticated;
set local role authenticated;
select lives_ok($$ select public.save_ai_agent_draft(pg_temp.a(), (select id from ag),
    (select v.id from public.ai_agent_versions v where v.agent_id = (select id from ag)),
    '{"knowledge_required": false}') $$, 'salvar rascunho aceita a chave');
select is((select v.knowledge_required from public.ai_agent_versions v
    where v.agent_id = (select id from ag)), false, 'e grava');
reset role;

-- ---------------------------------------------------------------------------
-- Camadas: quem grava e quem lê
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01');
set local role authenticated;
select is(pg_temp.code($$ select public.set_guardrail_layer(pg_temp.a(), 'promessa_semantica', true) $$),
  'ok', 'o administrador liga a camada');
select is(pg_temp.code($$ select public.set_guardrail_layer(pg_temp.a(), 'jailbreak', false) $$), 'ok',
  'e desliga outra');
select is(pg_temp.code($$ select public.set_guardrail_layer(pg_temp.a(), 'afirmacao_clinica', false) $$),
  '22023', 'a afirmação clínica não é escolha: recusada');
select is(pg_temp.code($$ select public.set_guardrail_layer(pg_temp.a(), 'jailbreak', null) $$), '22023',
  'sem valor: recusado');
select is(pg_temp.code($$ select public.set_guardrail_layer(pg_temp.b(), 'jailbreak', false) $$), '42501',
  'o administrador de A não mexe em B');
select is(pg_temp.code($$ insert into public.org_guardrail_layers (organization_id, layer, enabled)
    values (pg_temp.a(), 'x', true) $$), '42501', 'escrever direto na tabela: recusado');
reset role;
select pg_temp.act_as('02');
set local role authenticated;
select is(pg_temp.code($$ select public.set_guardrail_layer(pg_temp.b(), 'jailbreak', true) $$), 'ok',
  'o administrador de B grava a de B');
select is(pg_temp.val($$ select count(*)::text from public.org_guardrail_layers $$), '1',
  'B vê só a dela');
reset role;
select pg_temp.act_as('05');
set local role authenticated;
select is(pg_temp.code($$ select public.set_guardrail_layer(pg_temp.a(), 'jailbreak', true) $$), '42501',
  'quem publica sem ser administrador não grava');
reset role;
select pg_temp.act_as('03');
set local role authenticated;
select is(pg_temp.val($$ select count(*)::text from public.org_guardrail_layers $$), '2',
  'quem vê agentes lê as camadas de A');
select is(pg_temp.code($$ select public.set_guardrail_layer(pg_temp.a(), 'jailbreak', true) $$), '42501',
  'mas não grava');
reset role;
select pg_temp.act_as('04');
set local role authenticated;
select is(pg_temp.val($$ select count(*)::text from public.org_guardrail_layers $$), '0',
  'sem permissão de IA, nenhuma camada aparece');
reset role;
set local role anon;
select is(pg_temp.code($$ select public.set_guardrail_layer(pg_temp.a(), 'jailbreak', true) $$), '42501',
  'anônimo não grava');
reset role;
select cmp_ok((select count(*)::int from app.audit_log
    where organization_id = pg_temp.a() and entity = 'public.org_guardrail_layers'), '>=', 2,
  'a troca fica registrada');

-- ---------------------------------------------------------------------------
-- O que o turno lê e a evidência por texto
-- ---------------------------------------------------------------------------
insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash) values
  ('d6320000-0000-4000-8000-00000000000a', pg_temp.a(), 'whatsapp_waha', 'WhatsApp A', 'connected',
   repeat('7', 63) || 'a');
insert into public.contacts (id, organization_id, display_name, address_kind, address) values
  ('f6320000-0000-4000-8000-00000000000a', pg_temp.a(), 'Contato A', 'phone', '+351910000632');
insert into public.conversations (id, organization_id, channel_id, contact_id) values
  (pg_temp.cv('0a'), pg_temp.a(), 'd6320000-0000-4000-8000-00000000000a',
   'f6320000-0000-4000-8000-00000000000a');
insert into app.jobs (organization_id, kind, lane_key, payload)
values (pg_temp.a(), 'agent_turn', 'teste-632',
        jsonb_build_object('conversationId', pg_temp.cv('0a')));
create temp table job as select id from app.jobs where lane_key = 'teste-632';
grant select on job to service_role, authenticated;

create function pg_temp.material(p_org uuid, p_id text, p_name text, p_content text,
                                 p_archived boolean default false) returns void
language plpgsql as $$
declare
  v_source uuid := ('a6320000-0000-4000-8000-0000000000' || p_id)::uuid;
  v_version uuid := gen_random_uuid();
begin
  insert into public.knowledge_sources (id, organization_id, name, kind, file_name, file_ext, file_size, blob_path)
  values (v_source, p_org, p_name, 'file', 'a.txt', 'txt', 10, p_org || '/' || gen_random_uuid() || '.txt');
  insert into app.knowledge_versions (id, organization_id, source_id, embedding_model, status)
  values (v_version, p_org, v_source, 'm', 'ready');
  insert into app.knowledge_chunks
    (organization_id, source_id, version_id, position, content, content_hash, token_count, embedding)
  values (p_org, v_source, v_version, 0, p_content, 'h', 1,
          ('[' || repeat('0.1,', 1535) || '0.1]')::extensions.vector);
  update public.knowledge_sources
     set active_version_id = v_version,
         archived_at = case when p_archived then now() end,
         status = case when p_archived then 'archived' else status end
   where id = v_source;
end $$;
select pg_temp.material(pg_temp.a(), '01', 'Tabela A', 'A massagem custa 37 euros.');
select pg_temp.material(pg_temp.a(), '02', 'Preparo A', 'Para a massagem, traga toalha.');
select pg_temp.material(pg_temp.a(), '03', 'Velha A', 'A massagem custa 10 euros.', true);
select pg_temp.material(pg_temp.b(), '04', 'Tabela B', 'A massagem custa 99 reais.');

set local role service_role;
select is(public.agent_turn_guardrails((select id from job)),
  '{"jailbreak": false, "promessa_semantica": true}'::jsonb, 'o turno lê só as camadas da clínica do job');
select set_eq($$ select source_name from public.agent_knowledge_evidence(
    (select id from job), null, 'massagem') $$, array['Tabela A', 'Preparo A'],
  'todos os materiais da clínica do job, sem o arquivado e sem os de outra clínica');
select set_eq($$ select source_name from public.agent_knowledge_evidence(
    (select id from job), array['a6320000-0000-4000-8000-000000000001',
    'a6320000-0000-4000-8000-000000000004']::uuid[], 'massagem') $$, array['Tabela A'],
  'só as fontes pedidas; a de outra clínica não entra nem pedida');
select is_empty($$ select 1 from public.agent_knowledge_evidence(
    (select id from job), '{}'::uuid[], 'massagem') $$, 'lista vazia: nada');
reset role;
select pg_temp.act_as('01');
set local role authenticated;
select is(pg_temp.code($$ select public.agent_turn_guardrails((select id from job)) $$), '42501',
  'a tela não chama a leitura do turno');
select is(pg_temp.code($$ select * from public.agent_knowledge_evidence(1, null, 'massagem') $$), '42501',
  'nem a evidência');
reset role;

-- ---------------------------------------------------------------------------
-- Pontos de IA novos
-- ---------------------------------------------------------------------------
select is(app.ai_point_module('promise_semantic'), 'ai_agent', 'ponto da promessa');
select is(app.ai_point_module('jailbreak_detect'), 'ai_agent', 'ponto da manipulação');
select pg_temp.act_as('01');
set local role authenticated;
select is((select count(distinct o.point)::int from public.ai_point_overview(pg_temp.a()) o
    where o.point in ('promise_semantic', 'jailbreak_detect')), 2, 'os dois aparecem na tela da IA');
reset role;

select * from finish();
rollback;
