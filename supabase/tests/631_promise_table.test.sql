-- Tarefa 2.13 (PR B): tabela de promessa da clínica (desconto máximo e menor preço que a IA pode
-- citar) e o contexto de envio ampliado (fuso, moeda, tabela, preços do cadastro, conversa).
-- Tudo em begin/rollback; UUIDs fixos (a631…/b631…).
begin;
select plan(36);

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a6310000-0000-4000-8000-00000000000a', 'Clínica A631', 'teste-631-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30),
  ('b6310000-0000-4000-8000-00000000000b', 'Clínica B631', 'teste-631-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-631-%';

-- 01 administra A (vê e publica agentes) · 02 administra B · 03 membro de A que só VÊ agentes
-- (não publica) · 04 membro de A sem permissão de IA.
insert into auth.users (id, email)
select ('63100000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste631.local'
  from unnest(array['01', '02', '03', '04', '05']) as n;
insert into public.roles (id, organization_id, name) values
  ('c6310000-0000-4000-8000-000000000001', 'a6310000-0000-4000-8000-00000000000a', 'Admin'),
  ('c6310000-0000-4000-8000-000000000002', 'b6310000-0000-4000-8000-00000000000b', 'Admin'),
  ('c6310000-0000-4000-8000-000000000003', 'a6310000-0000-4000-8000-00000000000a', 'Só vê agentes'),
  ('c6310000-0000-4000-8000-000000000004', 'a6310000-0000-4000-8000-00000000000a', 'Sem IA'),
  ('c6310000-0000-4000-8000-000000000005', 'a6310000-0000-4000-8000-00000000000a', 'Publica sem ser admin');
insert into public.role_permissions (role_id, organization_id, permission_key)
select r.id, r.organization_id, k
  from public.roles r
 cross join unnest(array['ai_channels.conversations_view', 'ai_channels.agents_view',
                         'ai_channels.agents_edit', 'ai_channels.agents_publish']) as k
 where r.id::text in ('c6310000-0000-4000-8000-000000000001',
                      'c6310000-0000-4000-8000-000000000002',
                      'c6310000-0000-4000-8000-000000000005');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('c6310000-0000-4000-8000-000000000003', 'a6310000-0000-4000-8000-00000000000a',
   'ai_channels.agents_view'),
  ('c6310000-0000-4000-8000-000000000004', 'a6310000-0000-4000-8000-00000000000a',
   'ai_channels.conversations_view');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select r.organization_id, ('63100000-0000-4000-8000-0000000000' || right(r.id::text, 2))::uuid,
       'administrative', 'active', r.id
  from public.roles r where r.id::text like 'c6310000%';
-- 01 e 02 administram de verdade (perfil protegido); 05 publica agentes sem ser administrador.
update public.memberships m
   set role_id = (select r.id from public.roles r
                   where r.organization_id = m.organization_id and r.is_protected)
 where m.user_id in ('63100000-0000-4000-8000-000000000001',
                     '63100000-0000-4000-8000-000000000002');

create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a6310000-0000-4000-8000-00000000000a'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b6310000-0000-4000-8000-00000000000b'::uuid $$;
create function pg_temp.cv(p text) returns uuid language sql immutable as $$
  select ('e6310000-0000-4000-8000-0000000000' || p)::uuid $$;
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
    'sub', '63100000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated',
    'aal', 'aal1')::text, true) $$;
grant execute on function pg_temp.a(), pg_temp.b(), pg_temp.cv(text), pg_temp.val(text),
  pg_temp.code(text) to authenticated, anon, service_role;

-- ---------------------------------------------------------------------------
-- Padrão de fábrica
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select limits::text from app.promise_table_versions
    where organization_id = pg_temp.a() $$), '{"maxDiscountPercent": 0}',
  'clínica nova nasce com desconto máximo 0 % (a IA não cita desconto)');
select is(pg_temp.val($$ select count(*)::text from app.promise_table_pointers
    where organization_id in (pg_temp.a(), pg_temp.b()) $$), '2', 'as duas clínicas têm ponteiro');
select is(pg_temp.val($$ select app.seed_promise_table(pg_temp.a())::text $$), '',
  'semear de novo é inofensivo');
select is(pg_temp.val($$ select count(*)::text from app.promise_table_versions
    where organization_id = pg_temp.a() $$), '1', 'e não cria versão a mais');

-- ---------------------------------------------------------------------------
-- Versão imutável
-- ---------------------------------------------------------------------------
select is(pg_temp.code($$ update app.promise_table_versions set limits = '{"maxDiscountPercent": 50}'
    where organization_id = pg_temp.a() $$), '42501', 'ninguém altera uma versão (nem o dono do banco)');
select is(pg_temp.code($$ delete from app.promise_table_versions
    where organization_id = pg_temp.a() $$), '42501', 'nem apaga');
select is(pg_temp.code($$ update app.promise_table_pointers set organization_id = pg_temp.b()
    where organization_id = pg_temp.a() $$), 'P0L02', 'o ponteiro não troca de clínica (chave imutável)');
select is(pg_temp.code($$ insert into app.promise_table_versions (organization_id, limits)
    values (pg_temp.a(), '{"maxDiscountPercent": 101}') $$), '23514', 'desconto acima de 100 %: recusado');
select is(pg_temp.code($$ insert into app.promise_table_versions (organization_id, limits)
    values (pg_temp.a(), '{"minPriceCents": 10.5}') $$), '23514', 'preço mínimo com fração de centavo: recusado');
select is(pg_temp.code($$ insert into app.promise_table_versions (organization_id, limits)
    values (pg_temp.a(), '{"outra": 1}') $$), '23514', 'campo desconhecido: recusado');

-- ---------------------------------------------------------------------------
-- Leitura e troca dos limites (pela função, como a tela)
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01');
set local role authenticated;
select is(pg_temp.val(format($$ select public.promise_limits(%L)::text $$, pg_temp.a())),
  '{"maxDiscountPercent": 0}', 'o administrador de A lê os limites de A');
select is(pg_temp.code(format($$ select public.promise_limits(%L) $$, pg_temp.b())), '42501',
  'e não lê os de B');
select is(pg_temp.code(format($$ select public.set_promise_limits(%L, 10, 5000) $$, pg_temp.a())),
  'ok', 'o administrador troca os limites: 10 % e piso de 50,00');
select is(pg_temp.val(format($$ select public.promise_limits(%L)::text $$, pg_temp.a())),
  '{"minPriceCents": 5000, "maxDiscountPercent": 10}', 'os limites vigentes são os novos');
select is(pg_temp.code(format($$ select public.set_promise_limits(%L, 10, 5000) $$, pg_temp.a())),
  'ok', 'repetir os mesmos limites é aceito');
reset role;
select pg_temp.act_as('05');
set local role authenticated;
select is(pg_temp.code(format($$ select public.set_promise_limits(%L, 100, null) $$, pg_temp.a())),
  '42501', 'quem publica agentes sem ser administrador não troca os limites de dinheiro');
reset role;
select is(pg_temp.val($$ select count(*)::text from app.promise_table_versions
    where organization_id = pg_temp.a() $$), '2', 'repetir não cria versão (a de fábrica e a nova)');
select pg_temp.act_as('01');
set local role authenticated;
select is(pg_temp.code(format($$ select public.set_promise_limits(%L, 101, null) $$, pg_temp.a())),
  '22023', 'desconto acima de 100: recusado');
select is(pg_temp.code(format($$ select public.set_promise_limits(%L, 5, -1) $$, pg_temp.a())),
  '22023', 'preço mínimo negativo: recusado');
select is(pg_temp.code(format($$ select public.set_promise_limits(%L, null, null) $$, pg_temp.a())),
  '22023', 'desconto vazio: recusado');
select is(pg_temp.code(format($$ select public.set_promise_limits(%L, 5, 100) $$, pg_temp.b())),
  '42501', 'o administrador de A não troca os limites de B');
reset role;

select pg_temp.act_as('03');
set local role authenticated;
select is(pg_temp.val(format($$ select public.promise_limits(%L)::text $$, pg_temp.a())),
  '{"minPriceCents": 5000, "maxDiscountPercent": 10}', 'quem só vê agentes lê os limites');
select is(pg_temp.code(format($$ select public.set_promise_limits(%L, 99, 1) $$, pg_temp.a())),
  '42501', 'mas não troca: falta o portão de publicar');
reset role;
select pg_temp.act_as('04');
set local role authenticated;
select is(pg_temp.code(format($$ select public.promise_limits(%L) $$, pg_temp.a())), '42501',
  'sem permissão de IA: não lê os limites');
reset role;
set local role anon;
select is(pg_temp.code(format($$ select public.promise_limits(%L) $$, pg_temp.a())), '42501',
  'anônimo não lê');
reset role;

-- RLS direta nas tabelas (como authenticated, sem passar pela função).
select pg_temp.act_as('01');
set local role authenticated;
select is(pg_temp.val($$ select count(*)::text from app.promise_table_versions $$), '2',
  'A vê as 2 versões dela e nenhuma de B');
select is(pg_temp.val($$ select count(*)::text from app.promise_table_pointers $$), '1',
  'A vê o ponteiro dela e nenhum de B');
select is(pg_temp.code($$ insert into app.promise_table_versions (organization_id, limits)
    values (pg_temp.a(), '{"maxDiscountPercent": 90}') $$), '42501', 'escrever direto na tabela: recusado');
reset role;
select pg_temp.act_as('03');
set local role authenticated;
select is(pg_temp.val($$ select count(*)::text from app.promise_table_versions $$), '2',
  'quem vê agentes lê as versões de A');
reset role;
select pg_temp.act_as('04');
set local role authenticated;
select is(pg_temp.val($$ select count(*)::text from app.promise_table_versions $$), '0',
  'sem permissão de IA, nenhuma versão aparece');
reset role;

-- ---------------------------------------------------------------------------
-- Contexto de envio ampliado
-- ---------------------------------------------------------------------------
insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash) values
  ('d6310000-0000-4000-8000-00000000000a', pg_temp.a(), 'whatsapp_waha', 'WhatsApp A', 'connected',
   repeat('8', 63) || 'a'),
  ('d6310000-0000-4000-8000-00000000000b', pg_temp.b(), 'whatsapp_waha', 'WhatsApp B', 'connected',
   repeat('8', 63) || 'b');
insert into public.contacts (id, organization_id, display_name, address_kind, address) values
  ('f6310000-0000-4000-8000-00000000000a', pg_temp.a(), 'Contato A', 'phone', '+351910000631'),
  ('f6310000-0000-4000-8000-00000000000b', pg_temp.b(), 'Contato B', 'phone', '+5511900000631');
insert into public.conversations (id, organization_id, channel_id, contact_id) values
  (pg_temp.cv('0a'), pg_temp.a(), 'd6310000-0000-4000-8000-00000000000a',
   'f6310000-0000-4000-8000-00000000000a'),
  (pg_temp.cv('0b'), pg_temp.b(), 'd6310000-0000-4000-8000-00000000000b',
   'f6310000-0000-4000-8000-00000000000b');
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

-- Preço avulso de A (150,00) e plano mensal (480,00); B tem um serviço de 99,00 que A nunca vê.
insert into public.services (id, organization_id, name, duration_min, sells_single, single_price_cents) values
  ('f6310000-0000-4000-8000-0000000000a1', pg_temp.a(), 'Fisioterapia A', 60, true, 15000),
  ('f6310000-0000-4000-8000-0000000000b1', pg_temp.b(), 'Fisioterapia B', 60, true, 9900);
insert into public.service_plan_terms (organization_id, service_id, months, monthly_price_cents)
values (pg_temp.a(), 'f6310000-0000-4000-8000-0000000000a1', 3, 48000);

select is(pg_temp.val($$ select public.agent_send_gate_context(current_setting('t.a')::bigint)
    ->> 'timezone' $$), 'Europe/Lisbon', 'o fuso da clínica vem no contexto');
select is(pg_temp.val($$ select public.agent_send_gate_context(current_setting('t.b')::bigint)
    ->> 'currency' $$), 'BRL', 'a moeda da clínica vem no contexto');
select is(pg_temp.val($$ select public.agent_send_gate_context(current_setting('t.a')::bigint)
    -> 'promise' ->> 'maxDiscountPercent' $$), '10', 'a tabela de promessa vigente de A');
select is(pg_temp.val($$ select public.agent_send_gate_context(current_setting('t.b')::bigint)
    -> 'promise' ->> 'maxDiscountPercent' $$), '0', 'e a de B, que é a de fábrica');
select is(pg_temp.val($$ select (public.agent_send_gate_context(current_setting('t.a')::bigint)
    -> 'catalogCents')::text $$), '[15000, 48000]',
  'preços do cadastro de A (avulso e mensalidade do plano), sem o de B');
select is(pg_temp.val($$ select (public.agent_send_gate_context(current_setting('t.b')::bigint)
    -> 'catalogCents')::text $$), '[9900]', 'os de B, sem os de A');

select * from finish();
rollback;
