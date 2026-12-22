-- Tarefa 2.4n (Onda 2), PR A: avisos ao vivo. Cobre inbox_badge_counts (não lidas e à espera de
-- uma pessoa) e conversation_notice_facts (os fatos de quem recebe o aviso): isolamento entre duas
-- clínicas, permissão, anon, administrador, responsável e responsável do canal (inativo não conta),
-- o agente sem prompt, e que turn_snapshot continua devolvendo os mesmos fatos ao worker.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(33);

insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a6500000-0000-4000-8000-00000000000a', 'Aviso A', 'teste-650-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon'),
  ('b6500000-0000-4000-8000-00000000000b', 'Aviso B', 'teste-650-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');
update public.organizations set max_users = 20 where slug like 'teste-650-%';
select app.seed_default_roles(id) from public.organizations where slug like 'teste-650-%';
-- 01 administrador de A · 02 vê conversas em A · 03 vê conversas em A (responsável do canal)
-- 04 vê conversas em A, mas com vínculo inativo · 05 sem permissão em A · 06 vê conversas em B
insert into auth.users (id, email)
select ('65000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste650.local'
  from unnest(array['01','02','03','04','05','06']) as n;
insert into public.roles (id, organization_id, name) values
  ('c6500000-0000-4000-8000-000000000002', 'a6500000-0000-4000-8000-00000000000a', 'Conversas'),
  ('c6500000-0000-4000-8000-000000000005', 'a6500000-0000-4000-8000-00000000000a', 'Sem'),
  ('c6500000-0000-4000-8000-000000000006', 'b6500000-0000-4000-8000-00000000000b', 'Conversas');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('c6500000-0000-4000-8000-000000000002', 'a6500000-0000-4000-8000-00000000000a', 'ai_channels.conversations_view'),
  ('c6500000-0000-4000-8000-000000000006', 'b6500000-0000-4000-8000-00000000000b', 'ai_channels.conversations_view');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select 'a6500000-0000-4000-8000-00000000000a', '65000000-0000-4000-8000-000000000001',
       'administrative', 'active', r.id
  from public.roles r where r.organization_id = 'a6500000-0000-4000-8000-00000000000a' and r.is_protected;
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id) values
  ('a6500000-0000-4000-8000-00000000000a', '65000000-0000-4000-8000-000000000002', 'administrative', 'active', 'c6500000-0000-4000-8000-000000000002'),
  ('a6500000-0000-4000-8000-00000000000a', '65000000-0000-4000-8000-000000000003', 'administrative', 'active', 'c6500000-0000-4000-8000-000000000002'),
  ('a6500000-0000-4000-8000-00000000000a', '65000000-0000-4000-8000-000000000004', 'administrative', 'inactive', 'c6500000-0000-4000-8000-000000000002'),
  ('a6500000-0000-4000-8000-00000000000a', '65000000-0000-4000-8000-000000000005', 'administrative', 'active', 'c6500000-0000-4000-8000-000000000005'),
  ('b6500000-0000-4000-8000-00000000000b', '65000000-0000-4000-8000-000000000006', 'administrative', 'active', 'c6500000-0000-4000-8000-000000000006');

insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash) values
  ('d6500000-0000-4000-8000-00000000000a', 'a6500000-0000-4000-8000-00000000000a', 'whatsapp_waha', 'Recepção', 'connected', repeat('a', 64)),
  ('d6500000-0000-4000-8000-00000000000b', 'b6500000-0000-4000-8000-00000000000b', 'whatsapp_waha', 'Outra', 'connected', repeat('b', 64));
insert into public.contacts (id, organization_id, address_kind, address, display_name)
select ('e6500000-0000-4000-8000-00000000000' || n)::uuid,
       case when n in ('1','2','3','4') then 'a6500000-0000-4000-8000-00000000000a'::uuid
            else 'b6500000-0000-4000-8000-00000000000b'::uuid end,
       'phone', '+35191000000' || n, 'Contato ' || n
  from unnest(array['1','2','3','4','5']) as n;
-- c1 aberta, 2 não lidas · c2 aberta, pede pessoa (espera) · c3 aberta, pede pessoa mas já tem
-- responsável (02) · c4 encerrada, 5 não lidas · cb (clínica B) aberta, 1 não lida.
insert into public.conversations (id, organization_id, channel_id, contact_id, status, unread_count,
                                  handoff_at, assigned_user_id) values
  ('f6500000-0000-4000-8000-000000000001', 'a6500000-0000-4000-8000-00000000000a', 'd6500000-0000-4000-8000-00000000000a', 'e6500000-0000-4000-8000-000000000001', 'open', 2, null, null),
  ('f6500000-0000-4000-8000-000000000002', 'a6500000-0000-4000-8000-00000000000a', 'd6500000-0000-4000-8000-00000000000a', 'e6500000-0000-4000-8000-000000000002', 'open', 0, now(), null),
  ('f6500000-0000-4000-8000-000000000003', 'a6500000-0000-4000-8000-00000000000a', 'd6500000-0000-4000-8000-00000000000a', 'e6500000-0000-4000-8000-000000000003', 'open', 1, now(), '65000000-0000-4000-8000-000000000002'),
  ('f6500000-0000-4000-8000-000000000004', 'a6500000-0000-4000-8000-00000000000a', 'd6500000-0000-4000-8000-00000000000a', 'e6500000-0000-4000-8000-000000000004', 'closed', 5, null, null),
  ('f6500000-0000-4000-8000-0000000000b1', 'b6500000-0000-4000-8000-00000000000b', 'd6500000-0000-4000-8000-00000000000b', 'e6500000-0000-4000-8000-000000000005', 'open', 1, null, null);
insert into public.messages (organization_id, conversation_id, direction, author_kind, status, message_text)
values ('a6500000-0000-4000-8000-00000000000a', 'f6500000-0000-4000-8000-000000000001', 'in', 'contact', 'received', 'Olá, quero marcar');
-- 03 é responsável do canal; 04 também, mas com vínculo inativo; 05 também, mas sem a permissão.
insert into public.channel_responsibles (organization_id, channel_id, user_id) values
  ('a6500000-0000-4000-8000-00000000000a', 'd6500000-0000-4000-8000-00000000000a', '65000000-0000-4000-8000-000000000003'),
  ('a6500000-0000-4000-8000-00000000000a', 'd6500000-0000-4000-8000-00000000000a', '65000000-0000-4000-8000-000000000004'),
  ('a6500000-0000-4000-8000-00000000000a', 'd6500000-0000-4000-8000-00000000000a', '65000000-0000-4000-8000-000000000005');
-- c3 foi passada para 02 por 01.
insert into public.conversation_events (organization_id, conversation_id, kind, actor_user_id, target_user_id)
values ('a6500000-0000-4000-8000-00000000000a', 'f6500000-0000-4000-8000-000000000003', 'transferred',
        '65000000-0000-4000-8000-000000000001', '65000000-0000-4000-8000-000000000002');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '65000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true) $$;
create function pg_temp.code(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate || ':' || sqlerrm;
end;
$$;
create function pg_temp.a() returns uuid language sql immutable as $$ select 'a6500000-0000-4000-8000-00000000000a'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$ select 'b6500000-0000-4000-8000-00000000000b'::uuid $$;
create function pg_temp.c(n text) returns uuid language sql immutable as $$
  select ('f6500000-0000-4000-8000-00000000000' || n)::uuid $$;
grant execute on function pg_temp.act_as(text), pg_temp.code(text), pg_temp.a(), pg_temp.b(),
  pg_temp.c(text) to authenticated, anon;

select ok(not has_function_privilege('anon', 'public.inbox_badge_counts(uuid)', 'execute')
          and not has_function_privilege('anon', 'public.conversation_notice_facts(uuid, uuid)', 'execute'),
          'anon não executa as duas funções');
select ok(has_function_privilege('authenticated', 'public.inbox_badge_counts(uuid)', 'execute')
          and has_function_privilege('authenticated', 'public.conversation_notice_facts(uuid, uuid)', 'execute'),
          'authenticated executa as duas');
select ok(not has_function_privilege('authenticated', 'app.conversation_facts(uuid, uuid)', 'execute')
          and not has_function_privilege('authenticated', 'app.turn_agents(uuid, boolean)', 'execute'),
          'os ajudantes do esquema app não são chamáveis pela pessoa');
select ok(to_regprocedure('public.inbox_badge(uuid)') is null, 'inbox_badge saiu (ninguém mais usa)');

set local role authenticated;
-- Administrador de A.
select pg_temp.act_as('01');
select is(public.inbox_badge_counts(pg_temp.a()), '{"unread": 2, "waiting": 1}'::jsonb,
          'número do menu: 2 conversas abertas não lidas (a encerrada não conta), 1 espera pessoa');
select is(public.conversation_notice_facts(pg_temp.a(), pg_temp.c('1')) ->> 'meIsAdmin', 'true',
          'administrador: meIsAdmin');
select is(public.conversation_notice_facts(pg_temp.a(), pg_temp.c('1')) ->> 'shownName', 'Contato 1',
          'o nome mostrado vem do contato');
select is(public.conversation_notice_facts(pg_temp.a(), pg_temp.c('1')) ->> 'preview', 'Olá, quero marcar',
          'a prévia é o texto da última mensagem');
select is(public.conversation_notice_facts(pg_temp.a(), pg_temp.c('1')) ->> 'channelName', 'Recepção',
          'o nome do canal');
select is((public.conversation_notice_facts(pg_temp.a(), pg_temp.c('1')) ->> 'channelResponsibles')::int, 1,
          'responsáveis do canal: só 03 conta (04 inativo e 05 sem permissão não contam)');
select is(public.conversation_notice_facts(pg_temp.a(), pg_temp.c('3')) ->> 'assignedBy',
          '65000000-0000-4000-8000-000000000001', 'quem passou a conversa');
select ok(public.conversation_notice_facts(pg_temp.a(), pg_temp.c('3')) ->> 'assignedAt' is not null,
          'e quando');
select is(public.conversation_notice_facts(pg_temp.a(), pg_temp.c('3')) #>> '{snapshot,assignedUserId}',
          '65000000-0000-4000-8000-000000000002', 'os fatos de turn_snapshot vêm junto');
-- Isolamento: conversa de B pedida com a clínica A = nada; clínica B pedida por quem é de A = recusa.
select is(public.conversation_notice_facts(pg_temp.a(), 'f6500000-0000-4000-8000-0000000000b1'), null,
          'conversa de outra clínica = null (nunca vaza)');
select is(pg_temp.code($$ select public.conversation_notice_facts(pg_temp.b(), 'f6500000-0000-4000-8000-0000000000b1') $$),
          '42501:forbidden', 'quem é de A não lê fatos de B');
select is(pg_temp.code($$ select public.inbox_badge_counts(pg_temp.b()) $$), '42501:forbidden',
          'quem é de A não conta o número de B');
select is(public.conversation_notice_facts(pg_temp.a(), gen_random_uuid()), null, 'conversa que não existe = null');

-- Quem vê conversas em A, sem ser administrador: nunca recebe a lista de outras pessoas.
select pg_temp.act_as('02');
select is(public.conversation_notice_facts(pg_temp.a(), pg_temp.c('1')) ->> 'meIsAdmin', 'false', 'comum: não é administrador');
select is(public.conversation_notice_facts(pg_temp.a(), pg_temp.c('1')) ->> 'meIsChannelResponsible', 'false',
          '02 não é responsável do canal');
select ok(not (public.conversation_notice_facts(pg_temp.a(), pg_temp.c('1')) ? 'responsibles'),
          'a lista de responsáveis não sai (só a contagem)');
select pg_temp.act_as('03');
select is(public.conversation_notice_facts(pg_temp.a(), pg_temp.c('1')) ->> 'meIsChannelResponsible', 'true',
          '03 é responsável ativo do canal');
-- Sem permissão e sem vínculo ativo.
select pg_temp.act_as('05');
select is(pg_temp.code($$ select public.inbox_badge_counts(pg_temp.a()) $$), '42501:forbidden', 'sem permissão: o número recusa');
select is(pg_temp.code($$ select public.conversation_notice_facts(pg_temp.a(), pg_temp.c('1')) $$), '42501:forbidden',
          'sem permissão: os fatos recusam');
select pg_temp.act_as('04');
select is(pg_temp.code($$ select public.conversation_notice_facts(pg_temp.a(), pg_temp.c('1')) $$), '42501:forbidden',
          'vínculo inativo: recusa');
-- Clínica B enxerga só a dela.
select pg_temp.act_as('06');
select is(public.inbox_badge_counts(pg_temp.b()), '{"unread": 1, "waiting": 0}'::jsonb, 'B conta só o que é de B');
select is(public.conversation_notice_facts(pg_temp.b(), pg_temp.c('1')), null, 'B não lê conversa de A');
reset role;

-- anon: nem chamar.
set local role anon;
select is(pg_temp.code($$ select public.inbox_badge_counts('a6500000-0000-4000-8000-00000000000a') $$), '42501:permission denied for function inbox_badge_counts',
          'anon: permissão negada');
reset role;

-- Agente: os fatos trazem só a regra de quando entra, nunca o prompt.
insert into public.ai_agents (id, organization_id, name, priority, operation_mode)
values ('a6500000-0000-4000-8000-0000000000a1', 'a6500000-0000-4000-8000-00000000000a', 'Agente', 1, 'automatic');
insert into public.ai_agent_versions (id, organization_id, agent_id, version_number, display_name, system_prompt,
                                      trigger_config)
values ('a6500000-0000-4000-8000-0000000000e1', 'a6500000-0000-4000-8000-00000000000a',
        'a6500000-0000-4000-8000-0000000000a1', 1, 'Agente', 'PROMPT-SECRETO-650',
        '{"business_hours_only": true, "after_hours_notice": "AVISO-SECRETO-650"}');
update public.ai_agent_versions set status = 'published', published_at = now()
 where id = 'a6500000-0000-4000-8000-0000000000e1';
update public.ai_agents set published_version_id = 'a6500000-0000-4000-8000-0000000000e1'
 where id = 'a6500000-0000-4000-8000-0000000000a1';
set local role authenticated;
select pg_temp.act_as('02');
select is(jsonb_array_length(public.conversation_notice_facts(pg_temp.a(), pg_temp.c('1')) -> 'agents'), 1,
          'o agente automático publicado aparece');
select is(public.conversation_notice_facts(pg_temp.a(), pg_temp.c('1')) #> '{agents,0,config}', '{"trigger_config": {"business_hours_only": true}}'::jsonb,
          'do agente sai só a regra de quando entra: sem aviso de fora do horário nem o resto da configuração');
select ok(position('PROMPT-SECRETO-650' in public.conversation_notice_facts(pg_temp.a(), pg_temp.c('1'))::text) = 0,
          'o prompt do agente nunca sai nos fatos do aviso');
select ok(position('AVISO-SECRETO-650' in public.conversation_notice_facts(pg_temp.a(), pg_temp.c('1'))::text) = 0,
          'nem o texto do aviso de fora do horário');
reset role;
select is(
  (select jsonb_array_length(public.turn_snapshot(pg_temp.a(), pg_temp.c('1')) -> 'hours')),
  (select jsonb_array_length(app.conversation_facts(pg_temp.a(), pg_temp.c('1')) -> 'hours')),
  'turn_snapshot (worker) devolve os mesmos fatos que o aviso lê');

-- A equipe respondeu depois do pedido (sem assumir): deixa de esperar, como em "Aguardam pessoa".
insert into public.messages (organization_id, conversation_id, direction, author_kind, author_user_id,
                             status, message_text, created_at)
values ('a6500000-0000-4000-8000-00000000000a', 'f6500000-0000-4000-8000-000000000002', 'out', 'user',
        '65000000-0000-4000-8000-000000000001', 'sent', 'Já vamos ver', now() + interval '1 minute');
set local role authenticated;
select pg_temp.act_as('01');
select is((public.inbox_badge_counts(pg_temp.a()) ->> 'waiting')::int, 0,
          'resposta da equipe depois do pedido tira a conversa do "à espera"');
reset role;

select * from finish();
rollback;
