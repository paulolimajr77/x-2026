-- Tarefa 2.12e (PR B): citações do turno. app.agent_turn_traces.citations (formato, teto), gravação
-- por agent_turn_finish (só service_role; reexecução não duplica nem apaga), leitura pelo fio da
-- caixa (inbox_thread) só para quem vê conversas da clínica e sem vazar outra clínica.
-- Tudo em begin/rollback; UUIDs fixos (a629…/b629…).
begin;
select plan(23);

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a6290000-0000-4000-8000-00000000000a', 'Clínica A629', 'teste-629-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30),
  ('b6290000-0000-4000-8000-00000000000b', 'Clínica B629', 'teste-629-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-629-%';

-- 01 vê conversas em A · 02 vê conversas em B · 03 membro de A sem conversations_view.
insert into auth.users (id, email)
select ('62900000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste629.local'
  from unnest(array['01', '02', '03']) as n;
insert into public.roles (id, organization_id, name) values
  ('c6290000-0000-4000-8000-000000000001', 'a6290000-0000-4000-8000-00000000000a', 'Leitura'),
  ('c6290000-0000-4000-8000-000000000002', 'b6290000-0000-4000-8000-00000000000b', 'Leitura'),
  ('c6290000-0000-4000-8000-000000000003', 'a6290000-0000-4000-8000-00000000000a', 'Sem conversas');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('c6290000-0000-4000-8000-000000000001', 'a6290000-0000-4000-8000-00000000000a',
   'ai_channels.conversations_view'),
  ('c6290000-0000-4000-8000-000000000002', 'b6290000-0000-4000-8000-00000000000b',
   'ai_channels.conversations_view');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select r.organization_id, ('62900000-0000-4000-8000-0000000000' || right(r.id::text, 2))::uuid,
       'administrative', 'active', r.id
  from public.roles r where r.id::text like 'c6290000%';

create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a6290000-0000-4000-8000-00000000000a'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b6290000-0000-4000-8000-00000000000b'::uuid $$;
create function pg_temp.cv(p text) returns uuid language sql immutable as $$
  select ('e6290000-0000-4000-8000-0000000000' || p)::uuid $$;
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
    'sub', '62900000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated',
    'aal', 'aal1')::text, true) $$;
grant execute on function pg_temp.a(), pg_temp.b(), pg_temp.cv(text), pg_temp.val(text),
  pg_temp.code(text) to authenticated;

insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash) values
  ('d6290000-0000-4000-8000-00000000000a', pg_temp.a(), 'whatsapp_waha', 'WhatsApp A', 'connected',
   repeat('7', 63) || 'a'),
  ('d6290000-0000-4000-8000-00000000000b', pg_temp.b(), 'whatsapp_waha', 'WhatsApp B', 'connected',
   repeat('7', 63) || 'b');
insert into public.contacts (id, organization_id, display_name, address_kind, address) values
  ('f6290000-0000-4000-8000-00000000000a', pg_temp.a(), 'Contato A', 'phone', '+351910000629'),
  ('f6290000-0000-4000-8000-00000000000b', pg_temp.b(), 'Contato B', 'phone', '+5511900000629');
insert into public.conversations (id, organization_id, channel_id, contact_id) values
  (pg_temp.cv('0a'), pg_temp.a(), 'd6290000-0000-4000-8000-00000000000a',
   'f6290000-0000-4000-8000-00000000000a'),
  (pg_temp.cv('0b'), pg_temp.b(), 'd6290000-0000-4000-8000-00000000000b',
   'f6290000-0000-4000-8000-00000000000b');

-- Entrada de texto: o gatilho cria o job agent_turn de cada conversa.
insert into public.messages (organization_id, conversation_id, direction, author_kind,
                             message_text, status)
select organization_id, id, 'in', 'contact', 'Quanto custa a consulta?', 'received'
  from public.conversations where id in (pg_temp.cv('0a'), pg_temp.cv('0b'));
select set_config('t.a', (select max(id)::text from app.jobs where kind = 'agent_turn'
  and lane_key = 'conv:' || pg_temp.cv('0a')), true);
select set_config('t.b', (select max(id)::text from app.jobs where kind = 'agent_turn'
  and lane_key = 'conv:' || pg_temp.cv('0b')), true);
select public.agent_turn_begin(current_setting('t.a')::bigint, pg_temp.a(), pg_temp.cv('0a'), null, null);
select public.agent_turn_begin(current_setting('t.b')::bigint, pg_temp.b(), pg_temp.cv('0b'), null, null);

create function pg_temp.finish(p_job text, p_cit jsonb) returns text language sql as $$
  select pg_temp.code(format('select public.agent_turn_finish(%s, %L, null, 1, %L, %L, 100, %L)',
    current_setting(p_job), 'replied', '[]', '[]', p_cit)) $$;
create function pg_temp.cit(n int) returns jsonb language sql as $$
  select coalesce(jsonb_agg(jsonb_build_object('material', 'Tabela ' || g, 'text',
    'Consulta de fisioterapia: 40 euros.', 'similarity', 0.82)), '[]')
    from generate_series(1, n) g $$;

-- ---------------------------------------------------------------------------
-- Coluna, formato e teto
-- ---------------------------------------------------------------------------
select has_column('app', 'agent_turn_traces', 'citations', 'o traço tem a coluna citations');
select is(pg_temp.val($$ select column_default from information_schema.columns
    where table_schema = 'app' and table_name = 'agent_turn_traces' and column_name = 'citations' $$),
  $$'[]'::jsonb$$, 'padrão: lista vazia');
select is(pg_temp.val($$ select citations::text from app.agent_turn_traces
    where job_id = current_setting('t.a')::bigint $$), '[]', 'turno recém-começado: sem citações');
select is(pg_temp.finish('t.a', '{"material":"x"}'), '23514', 'citações que não são lista: recusadas');
select is(pg_temp.finish('t.a', jsonb_build_array(string_agg(md5(g::text), ''))), '23514',
  'citações acima do teto de 16000 bytes: recusadas')
  from generate_series(1, 600) g;

-- ---------------------------------------------------------------------------
-- Gravação: só o worker; reexecução não duplica nem apaga
-- ---------------------------------------------------------------------------
select is(pg_temp.finish('t.a', pg_temp.cit(2)), 'ok', 'termina o turno com duas citações');
select is(pg_temp.val($$ select jsonb_array_length(citations)::text from app.agent_turn_traces
    where job_id = current_setting('t.a')::bigint $$), '2', 'o traço guarda as duas');
select is(pg_temp.finish('t.a', pg_temp.cit(2)), 'ok', 'mesmo job de novo: ok');
select is(pg_temp.val($$ select jsonb_array_length(citations)::text from app.agent_turn_traces
    where job_id = current_setting('t.a')::bigint $$), '2', 'repetir não duplica');
select is(pg_temp.finish('t.a', '[]'), 'ok', 'fechar de novo sem citações');
select is(pg_temp.val($$ select jsonb_array_length(citations)::text from app.agent_turn_traces
    where job_id = current_setting('t.a')::bigint $$), '2', 'e também não apaga as que já tinha');

select is(has_function_privilege('authenticated',
    'public.agent_turn_finish(bigint, text, text, integer, jsonb, jsonb, bigint, jsonb)', 'execute'),
  false, 'quem está logado não grava o traço');
select is(has_function_privilege('anon',
    'public.agent_turn_finish(bigint, text, text, integer, jsonb, jsonb, bigint, jsonb)', 'execute'),
  false, 'anônimo não grava o traço');

-- ---------------------------------------------------------------------------
-- Leitura pelo fio da caixa
-- ---------------------------------------------------------------------------
insert into public.messages (organization_id, conversation_id, direction, author_kind, message_text,
                             status, agent_turn_id)
select t.organization_id, t.conversation_id, 'out', 'agent', 'São 40 euros.', 'sent', t.id
  from app.agent_turn_traces t where t.job_id in
    (current_setting('t.a')::bigint, current_setting('t.b')::bigint);
insert into public.messages (organization_id, conversation_id, direction, author_kind, message_text,
                             status)
values (pg_temp.a(), pg_temp.cv('0a'), 'out', 'user', 'Combinado.', 'sent');
select is(pg_temp.finish('t.b', pg_temp.cit(1)), 'ok', 'termina o turno de B com uma citação');

select pg_temp.act_as('01');
set local role authenticated;
select is(pg_temp.val(format($$ select jsonb_array_length(citations)::text
    from public.inbox_thread(%L, %L) where author_kind = 'agent' $$, pg_temp.a(), pg_temp.cv('0a'))),
  '2', 'a mensagem da IA traz as citações do traço');
select is(pg_temp.val(format($$ select (citations is null)::text
    from public.inbox_thread(%L, %L) where author_kind = 'user' $$, pg_temp.a(), pg_temp.cv('0a'))),
  'true', 'mensagem da equipe e mensagem sem busca: sem citações');
select is(pg_temp.val(format($$ select count(*)::text from public.inbox_thread(%L, %L)
    where citations = '[]'::jsonb $$, pg_temp.a(), pg_temp.cv('0a'))),
  '0', 'nunca devolve lista vazia: sem busca é nulo');
select is(pg_temp.val(format($$ select (citations -> 0 ->> 'material') || '|' || (citations -> 0 ->> 'text')
    from public.inbox_thread(%L, %L) where author_kind = 'agent' $$, pg_temp.a(), pg_temp.cv('0a'))),
  'Tabela 1|Consulta de fisioterapia: 40 euros.', 'material e trecho, sem id interno');
select is(pg_temp.val(format($$ select count(*)::text from public.inbox_thread(%L, %L)
    where citations::text like '%%source%%' or citations::text like '%%organization%%' $$,
    pg_temp.a(), pg_temp.cv('0a'))), '0', 'nenhum id de fonte nem de clínica nas citações');
select is(pg_temp.code(format($$ select * from public.inbox_thread(%L, %L) $$, pg_temp.b(), pg_temp.cv('0b'))),
  '42501', 'quem só é de A não lê a conversa de B (clínica errada)');
select is(pg_temp.code(format($$ select * from public.inbox_thread(%L, %L) $$, pg_temp.a(), pg_temp.cv('0b'))),
  '22023', 'conversa de B pedida pela clínica A: não existe para A');
reset role;

select pg_temp.act_as('02');
set local role authenticated;
select is(pg_temp.val(format($$ select jsonb_array_length(citations)::text
    from public.inbox_thread(%L, %L) where author_kind = 'agent' $$, pg_temp.b(), pg_temp.cv('0b'))),
  '1', 'B lê só as citações do próprio traço');
reset role;

select pg_temp.act_as('03');
set local role authenticated;
select is(pg_temp.code(format($$ select * from public.inbox_thread(%L, %L) $$, pg_temp.a(), pg_temp.cv('0a'))),
  '42501', 'sem conversations_view não lê o fio nem as citações');
reset role;

select * from finish();
rollback;
