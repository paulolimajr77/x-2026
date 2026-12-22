-- Tarefa 2.11b-A (PR A): a IA lê os serviços e os preços da clínica (public.agent_services) e a trava
-- de preço passa a conhecer os preços por profissional (agent_send_gate_context.catalogCents).
-- Só service_role; a clínica sai SEMPRE da linha do job. Tudo em begin/rollback; UUIDs a648…/b648….
begin;
select plan(31);

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a6480000-0000-4000-8000-00000000000a', 'Clínica A648', 'teste-648-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30),
  ('b6480000-0000-4000-8000-00000000000b', 'Clínica B648', 'teste-648-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-648-%';

-- 01 administra A · 02 Ana, 03 Rui: profissionais de A · 04 Inês: profissional INATIVA de A ·
-- 05 profissional de B.
insert into auth.users (id, email)
select ('64800000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste648.local'
  from unnest(array['01', '02', '03', '04', '05']) as n;
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('64800000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, v.st,
       (select r.id from public.roles r where r.organization_id = v.org and r.is_protected)
  from (values
    ('a6480000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'active'),
    ('a6480000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'active'),
    ('a6480000-0000-4000-8000-00000000000a'::uuid, '03', 'health_professional', 'active'),
    ('a6480000-0000-4000-8000-00000000000a'::uuid, '04', 'health_professional', 'inactive'),
    ('b6480000-0000-4000-8000-00000000000b'::uuid, '05', 'health_professional', 'active')
  ) as v(org, n, kind, st);
insert into public.user_profiles (user_id, full_name)
select ('64800000-0000-4000-8000-0000000000' || n)::uuid, nm
  from (values ('01', 'Admin A'), ('02', 'Ana Dias'), ('03', 'Rui Costa'), ('04', 'Inês Inativa'),
               ('05', 'Bruno de B')) x(n, nm)
on conflict (user_id) do update set full_name = excluded.full_name;

create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a6480000-0000-4000-8000-00000000000a'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b6480000-0000-4000-8000-00000000000b'::uuid $$;
create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('64800000-0000-4000-8000-0000000000' || p)::uuid $$;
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
    'sub', '64800000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated',
    'aal', 'aal1')::text, true) $$;
grant execute on function pg_temp.a(), pg_temp.b(), pg_temp.u(text), pg_temp.val(text),
  pg_temp.code(text) to authenticated, anon, service_role;

-- Serviços de A:
--  Fisioterapia (50 min): avulso 60,00, packs de 5 (270,00) e 10 (500,00) ativos e de 20 INATIVO,
--    plano de 3 meses a 480,00; Ana e Rui na lista; o Rui com avulso 55,00 e pack de 5 a 250,00.
--  Pilates em grupo: turma, só pack de 8 (280,00), SEM lista (todos os profissionais ativos fazem).
--  Massagem: INATIVA. Serviço com nome de 80 caracteres e emoji, e descrição de 500.
-- B tem um serviço de 99,00 que A nunca vê.
insert into public.services (id, organization_id, name, duration_min, description, is_group_class,
    sells_single, sells_package, sells_plan, single_price_cents, plan_sessions_per_week, status) values
  ('f6480000-0000-4000-8000-0000000000a1', pg_temp.a(), 'Fisioterapia', 50, 'Reabilitação.', false,
   true, true, true, 6000, 2, 'active'),
  ('f6480000-0000-4000-8000-0000000000a2', pg_temp.a(), 'Pilates em grupo', 60, null, true,
   false, true, false, 4000, null, 'active'),
  ('f6480000-0000-4000-8000-0000000000a3', pg_temp.a(), 'Massagem', 30, null, false,
   true, false, false, 5000, null, 'inactive'),
  ('f6480000-0000-4000-8000-0000000000a4', pg_temp.a(), repeat('😀', 40), 30, repeat('ç', 500),
   false, true, false, false, 100, null, 'active'),
  ('f6480000-0000-4000-8000-0000000000b1', pg_temp.b(), 'Fisioterapia B', 60, null, false,
   true, true, false, 9900, null, 'active');
insert into public.service_packs (id, organization_id, service_id, sessions, total_cents, active) values
  ('e6480000-0000-4000-8000-0000000000a5', pg_temp.a(), 'f6480000-0000-4000-8000-0000000000a1', 5, 27000, true),
  ('e6480000-0000-4000-8000-0000000000a6', pg_temp.a(), 'f6480000-0000-4000-8000-0000000000a1', 10, 50000, true),
  ('e6480000-0000-4000-8000-0000000000a7', pg_temp.a(), 'f6480000-0000-4000-8000-0000000000a1', 20, 90000, false),
  ('e6480000-0000-4000-8000-0000000000a8', pg_temp.a(), 'f6480000-0000-4000-8000-0000000000a2', 8, 28000, true),
  ('e6480000-0000-4000-8000-0000000000b5', pg_temp.b(), 'f6480000-0000-4000-8000-0000000000b1', 4, 33333, true);
insert into public.service_plan_terms (organization_id, service_id, months, monthly_price_cents) values
  (pg_temp.a(), 'f6480000-0000-4000-8000-0000000000a1', 3, 48000);
insert into public.service_professionals (organization_id, service_id, user_id, single_price_cents) values
  (pg_temp.a(), 'f6480000-0000-4000-8000-0000000000a1', pg_temp.u('02'), null),
  (pg_temp.a(), 'f6480000-0000-4000-8000-0000000000a1', pg_temp.u('03'), 5500);
insert into public.service_pack_prices (organization_id, pack_id, user_id, total_cents) values
  (pg_temp.a(), 'e6480000-0000-4000-8000-0000000000a5', pg_temp.u('03'), 25000);

-- Jobs do turno: um por clínica.
insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash) values
  ('d6480000-0000-4000-8000-00000000000a', pg_temp.a(), 'whatsapp_waha', 'WhatsApp A', 'connected',
   repeat('9', 63) || 'a'),
  ('d6480000-0000-4000-8000-00000000000b', pg_temp.b(), 'whatsapp_waha', 'WhatsApp B', 'connected',
   repeat('9', 63) || 'b');
insert into public.contacts (id, organization_id, display_name, address_kind, address) values
  ('f6480000-0000-4000-8000-0000000000ca', pg_temp.a(), 'Contato A', 'phone', '+351910000648'),
  ('f6480000-0000-4000-8000-0000000000cb', pg_temp.b(), 'Contato B', 'phone', '+5511900000648');
insert into public.conversations (id, organization_id, channel_id, contact_id) values
  ('e6480000-0000-4000-8000-0000000000ca', pg_temp.a(), 'd6480000-0000-4000-8000-00000000000a',
   'f6480000-0000-4000-8000-0000000000ca'),
  ('e6480000-0000-4000-8000-0000000000cb', pg_temp.b(), 'd6480000-0000-4000-8000-00000000000b',
   'f6480000-0000-4000-8000-0000000000cb');
insert into public.messages (organization_id, conversation_id, direction, author_kind,
                             message_text, status)
select organization_id, id, 'in', 'contact', 'Quais serviços e preços?', 'received'
  from public.conversations where id::text like 'e6480000%';
select set_config('t.a', (select max(id)::text from app.jobs where kind = 'agent_turn'
  and lane_key = 'conv:e6480000-0000-4000-8000-0000000000ca'), true);
select set_config('t.b', (select max(id)::text from app.jobs where kind = 'agent_turn'
  and lane_key = 'conv:e6480000-0000-4000-8000-0000000000cb'), true);

-- ---------------------------------------------------------------------------
-- Privilégios: só service_role
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select count(*)::text from pg_proc p
   where p.oid = 'public.agent_services(bigint)'::regprocedure and p.prosecdef
     and has_function_privilege('service_role', p.oid, 'EXECUTE')
     and not has_function_privilege('anon', p.oid, 'EXECUTE')
     and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
     and not has_function_privilege('public', p.oid, 'EXECUTE') $$),
  '1', 'agent_services: security definer, só service_role');
select pg_temp.act_as('01');
set local role authenticated;
select is(pg_temp.code($$ select public.agent_services(1) $$), '42501',
  'authenticated não chama agent_services');
select is(pg_temp.code($$ select public.agent_send_gate_context(1) $$), '42501',
  'authenticated continua sem chamar agent_send_gate_context');
reset role;
set local role anon;
select is(pg_temp.code($$ select public.agent_services(1) $$), '42501', 'anon não chama agent_services');
reset role;
select is(pg_temp.val($$ select has_function_privilege('service_role',
    'public.agent_send_gate_context(bigint)', 'EXECUTE')::text $$), 'true',
  'agent_send_gate_context continua com o service_role');

-- ---------------------------------------------------------------------------
-- O que a IA lê de A
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select (select string_agg(s ->> 'name', ',' order by s ->> 'name')
    from jsonb_array_elements(public.agent_services(current_setting('t.a')::bigint)) s) $$),
  repeat('😀', 40) || ',Fisioterapia,Pilates em grupo',
  'só serviço ativo da clínica do job, em ordem de nome; nome de 80 caracteres com emoji inteiro');
select is(pg_temp.val($$ select (s ->> 'description') = repeat('ç', 500) from
    jsonb_array_elements(public.agent_services(current_setting('t.a')::bigint)) s
    where s ->> 'name' = repeat('😀', 40) $$), 'true', 'descrição de 500 caracteres passa inteira');
select is(pg_temp.val($$ select concat_ws('|', s ->> 'durationMinutes', s ->> 'isGroupClass',
      s ->> 'sellsSingle', s ->> 'singlePriceCents', s ->> 'description')
    from jsonb_array_elements(public.agent_services(current_setting('t.a')::bigint)) s
    where s ->> 'name' = 'Fisioterapia' $$), '50|false|true|6000|Reabilitação.',
  'duração, turma, avulso e preço do serviço');
select is(pg_temp.val($$ select (s -> 'packs')::text
    from jsonb_array_elements(public.agent_services(current_setting('t.a')::bigint)) s
    where s ->> 'name' = 'Fisioterapia' $$),
  '[{"sessions": 5, "totalCents": 27000}, {"sessions": 10, "totalCents": 50000}]',
  'só pack ativo, por número de sessões, com o total gravado (nada calculado)');
select is(pg_temp.val($$ select (s -> 'plans')::text
    from jsonb_array_elements(public.agent_services(current_setting('t.a')::bigint)) s
    where s ->> 'name' = 'Fisioterapia' $$), '[{"months": 3, "monthlyPriceCents": 48000}]',
  'plano mensal: meses e mensalidade gravados');
select is(pg_temp.val($$ select (s ->> 'singlePriceCents') is null
    from jsonb_array_elements(public.agent_services(current_setting('t.a')::bigint)) s
    where s ->> 'name' = 'Pilates em grupo' $$), 'true',
  'serviço que não vende avulso não mostra preço avulso');
select is(pg_temp.val($$ select concat_ws('|', s ->> 'isGroupClass', (s -> 'packs')::text)
    from jsonb_array_elements(public.agent_services(current_setting('t.a')::bigint)) s
    where s ->> 'name' = 'Pilates em grupo' $$), 'true|[{"sessions": 8, "totalCents": 28000}]',
  'a turma e o pack dela');
select is(pg_temp.val($$ select (s -> 'plans')::text
    from jsonb_array_elements(public.agent_services(current_setting('t.a')::bigint)) s
    where s ->> 'name' = 'Pilates em grupo' $$), '[]', 'sem plano: lista vazia');

-- Profissionais: a lista do serviço (Ana e Rui) com o preço próprio, se houver; sem lista, todos os ativos.
select is(pg_temp.val($$ select (select string_agg(p ->> 'name', ',' order by p ->> 'name')
      from jsonb_array_elements(s -> 'professionals') p)
    from jsonb_array_elements(public.agent_services(current_setting('t.a')::bigint)) s
    where s ->> 'name' = 'Fisioterapia' $$), 'Ana Dias,Rui Costa', 'profissionais da lista do serviço');
select is(pg_temp.val($$ select (p ->> 'singlePriceCents') || '|' || (p -> 'packs')::text
    from jsonb_array_elements(public.agent_services(current_setting('t.a')::bigint)) s,
         jsonb_array_elements(s -> 'professionals') p
    where s ->> 'name' = 'Fisioterapia' and p ->> 'name' = 'Rui Costa' $$),
  '5500|[{"sessions": 5, "totalCents": 25000}]', 'preço avulso e de pack próprios do profissional');
select is(pg_temp.val($$ select (p ->> 'singlePriceCents') is null and (p -> 'packs')::text = '[]'
    from jsonb_array_elements(public.agent_services(current_setting('t.a')::bigint)) s,
         jsonb_array_elements(s -> 'professionals') p
    where s ->> 'name' = 'Fisioterapia' and p ->> 'name' = 'Ana Dias' $$), 'true',
  'sem preço próprio, o profissional não mostra preço');
select is(pg_temp.val($$ select (select string_agg(p ->> 'name', ',' order by p ->> 'name')
      from jsonb_array_elements(s -> 'professionals') p)
    from jsonb_array_elements(public.agent_services(current_setting('t.a')::bigint)) s
    where s ->> 'name' = 'Pilates em grupo' $$), 'Ana Dias,Rui Costa',
  'serviço sem lista: todos os profissionais ativos (a inativa e o de B ficam de fora)');
select is(pg_temp.val($$ select count(*)::text from public.agent_services(current_setting('t.a')::bigint) s,
    jsonb_array_elements(s) x where x::text ~ '(Inês|Bruno|Admin A|99,00|9900|33333)' $$), '0',
  'nada da inativa, de B nem do administrador');
select is(pg_temp.val($$ select (public.agent_services(current_setting('t.a')::bigint))::text !~
    '(user_id|userId|organization|"email")' $$), 'true', 'nenhum id de pessoa nem da clínica na resposta');

-- ---------------------------------------------------------------------------
-- Isolamento entre as duas clínicas (o job manda; nenhum argumento muda a clínica)
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select (select string_agg(s ->> 'name', ',')
    from jsonb_array_elements(public.agent_services(current_setting('t.b')::bigint)) s) $$),
  'Fisioterapia B', 'B só enxerga o serviço dela');
select is(pg_temp.val($$ select (public.agent_services(current_setting('t.b')::bigint))::text
    !~ '(Pilates|: 27000|: 48000|Ana|Rui)' $$), 'true', 'e nenhum preço nem pessoa de A');
select is(pg_temp.val($$ select (s -> 'professionals')::text from
    jsonb_array_elements(public.agent_services(current_setting('t.b')::bigint)) s $$),
  '[{"id": "64800000-0000-4000-8000-000000000005", "name": "Bruno de B", "packs": [], "singlePriceCents": null}]',
  'o profissional de B (sem lista: todos os ativos de B)');
select matches(pg_temp.val($$ select public.agent_services(0)::text $$), '^ERRO 22023',
  'job que não existe: recusa');

-- ---------------------------------------------------------------------------
-- Serviço sem nada: lista vazia, não erro; mais de 60: corta em 60
-- ---------------------------------------------------------------------------
update public.services set status = 'inactive' where organization_id = pg_temp.b();
select is(pg_temp.val($$ select public.agent_services(current_setting('t.b')::bigint)::text $$), '[]',
  'clínica sem serviço ativo: lista vazia');
insert into public.services (organization_id, name, duration_min, sells_single, single_price_cents, status)
select pg_temp.b(), 'Extra ' || lpad(n::text, 3, '0'), 30, true, 100, 'active'
  from generate_series(1, 70) n;
select is(pg_temp.val($$ select jsonb_array_length(public.agent_services(current_setting('t.b')::bigint))::text $$),
  '60', 'até 60 serviços');

-- ---------------------------------------------------------------------------
-- A trava de preço: o catálogo de A inclui os preços por profissional, sem os de B
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select (public.agent_send_gate_context(current_setting('t.a')::bigint)
    -> 'catalogCents')::text $$),
  '[100, 6000, 27000, 28000, 48000, 50000]',
  'catalogCents de A: avulso, packs ativos e plano; o preço por profissional (55,00 e 250,00) deixou de provar (PR B)');
select is(pg_temp.val($$ select (public.agent_send_gate_context(current_setting('t.a')::bigint)
    -> 'catalogCents')::text !~ '(9900|33333|90000)' $$), 'true',
  'sem o preço de B nem o do pack inativo');
select is(pg_temp.val($$ select (public.agent_send_gate_context(current_setting('t.b')::bigint)
    -> 'catalogCents')::text !~ '(6000|5500|25000|27000)' $$), 'true',
  'o catálogo de B não traz preço de A');
-- Preço por profissional de serviço INATIVO ou de profissional que saiu da lista não vale como lastro.
insert into public.service_professionals (organization_id, service_id, user_id, single_price_cents)
values (pg_temp.a(), 'f6480000-0000-4000-8000-0000000000a3', pg_temp.u('02'), 7777);
select is(pg_temp.val($$ select (public.agent_send_gate_context(current_setting('t.a')::bigint)
    -> 'catalogCents')::text !~ '7777' $$), 'true', 'preço de profissional de serviço inativo não é lastro');
select is(pg_temp.val($$ select public.agent_send_gate_context(current_setting('t.a')::bigint)
    ->> 'timezone' $$), 'Europe/Lisbon', 'o resto do contexto de envio continua igual (fuso)');
select is(pg_temp.val($$ select (public.agent_send_gate_context(current_setting('t.a')::bigint)
    -> 'promise' ->> 'maxDiscountPercent') $$), '0', 'e a tabela de promessa');

select * from finish();
rollback;
