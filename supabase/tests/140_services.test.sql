-- Serviços (tarefa 1.5): public.services, service_package_tiers, service_plan_terms e a
-- função save_service. Cobre: restrições de valor (centavos inteiros, faixas, IVA), o gatilho
-- de IVA por país, a ligação entre clínicas por chave estrangeira composta, a troca atômica de
-- faixas e vigências, permissão (Profissional não grava) e isolamento A x B.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(62);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Brasil, B = Portugal
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a1400000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-140-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo'),
  ('b1400000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-140-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');

select app.seed_default_roles('a1400000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b1400000-0000-4000-8000-00000000000b');

insert into auth.users (id, email) values
  ('14000000-0000-4000-8000-000000000001', 'ua@teste140.local'),
  ('14000000-0000-4000-8000-000000000002', 'up@teste140.local'),
  ('14000000-0000-4000-8000-000000000003', 'ub@teste140.local');

insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, v.usr, v.ctype, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a1400000-0000-4000-8000-00000000000a'::uuid, '14000000-0000-4000-8000-000000000001'::uuid, 'administrative',      'Administrador(a)'),
    ('a1400000-0000-4000-8000-00000000000a'::uuid, '14000000-0000-4000-8000-000000000002'::uuid, 'health_professional', 'Profissional'),
    ('b1400000-0000-4000-8000-00000000000b'::uuid, '14000000-0000-4000-8000-000000000003'::uuid, 'administrative',      'Administrador(a)')
  ) as v(org, usr, ctype, role_name);

-- Um serviço de cada clínica para as chaves estrangeiras e o isolamento.
insert into public.services (id, organization_id, name, duration_min, sells_single, single_price_cents) values
  ('f1400000-0000-4000-8000-0000000000a1', 'a1400000-0000-4000-8000-00000000000a', 'Serviço A', 60, true, 15000),
  ('f1400000-0000-4000-8000-0000000000b1', 'b1400000-0000-4000-8000-00000000000b', 'Serviço B', 60, true, 15000);

-- ===========================================================================
-- Estrutura
-- ===========================================================================
select has_table('public', 'services', 'services existe');
select has_table('public', 'service_package_tiers', 'service_package_tiers existe');
select has_table('public', 'service_plan_terms', 'service_plan_terms existe');
select ok(
  (select bool_and(relrowsecurity) from pg_class
    where oid in ('public.services'::regclass, 'public.service_package_tiers'::regclass,
                  'public.service_plan_terms'::regclass)),
  'as três tabelas têm RLS ligado'
);
select ok(
  (select count(*) = 3 from pg_trigger
    where tgname = 'audit_row_change'
      and tgrelid in ('public.services'::regclass, 'public.service_package_tiers'::regclass,
                      'public.service_plan_terms'::regclass)),
  'as três tabelas têm o gatilho de registro'
);
select ok(
  (select count(*) = 3 from pg_trigger
    where tgname = 'zz_guard_immutable_keys'
      and tgrelid in ('public.services'::regclass, 'public.service_package_tiers'::regclass,
                      'public.service_plan_terms'::regclass)),
  'as três tabelas têm a guarda de chaves'
);
select col_type_is('public', 'services', 'single_price_cents', 'bigint', 'preço avulso é bigint (centavos)');
select col_type_is('public', 'service_package_tiers', 'unit_price_cents', 'bigint', 'preço da faixa é bigint (centavos)');
select col_type_is('public', 'service_plan_terms', 'monthly_price_cents', 'bigint', 'mensalidade é bigint (centavos)');
select ok(
  not has_table_privilege('anon', 'public.services', 'SELECT')
  and has_table_privilege('authenticated', 'public.services', 'INSERT')
  and has_table_privilege('authenticated', 'public.service_plan_terms', 'DELETE'),
  'anon não lê; authenticated escreve (a RLS decide)'
);

-- ===========================================================================
-- Restrições de valor (como postgres)
-- ===========================================================================
select throws_ok(
  $$ insert into public.services (organization_id, name, duration_min, single_price_cents)
     values ('b1400000-0000-4000-8000-00000000000b', 'Sem venda', 60, 100) $$,
  '23514', null, 'serviço sem nenhuma forma de venda viola'
);
select throws_ok(
  $$ insert into public.services (organization_id, name, duration_min, sells_single)
     values ('b1400000-0000-4000-8000-00000000000b', 'Avulso sem preço', 60, true) $$,
  '23514', null, 'avulso sem o valor avulso viola (1.33: só pacote não exige o avulso)'
);
select throws_ok(
  $$ insert into public.services (organization_id, name, duration_min, sells_plan)
     values ('b1400000-0000-4000-8000-00000000000b', 'Plano sem frequência', 60, true) $$,
  '23514', null, 'plano sem atendimentos por semana viola'
);
select throws_ok(
  $$ insert into public.services (organization_id, name, duration_min, sells_single, single_price_cents, vat_mode)
     values ('b1400000-0000-4000-8000-00000000000b', 'IVA sem taxa', 60, true, 100, 'rate') $$,
  '23514', null, 'IVA por taxa sem a taxa viola'
);
select throws_ok(
  $$ insert into public.services (organization_id, name, duration_min, sells_single, single_price_cents, vat_mode)
     values ('b1400000-0000-4000-8000-00000000000b', 'Isento sem motivo', 60, true, 100, 'exempt') $$,
  '23514', null, 'IVA isento sem motivo viola'
);
select throws_ok(
  $$ insert into public.services (organization_id, name, duration_min, sells_single, single_price_cents, vat_mode, vat_exemption_reason)
     values ('b1400000-0000-4000-8000-00000000000b', 'Isento branco', 60, true, 100, 'exempt', '   ') $$,
  '23514', null, 'IVA isento com motivo em branco viola'
);
select throws_ok(
  $$ insert into public.services (organization_id, name, duration_min, sells_single, single_price_cents)
     values ('b1400000-0000-4000-8000-00000000000b', 'Curto', 4, true, 100) $$,
  '23514', null, 'duração abaixo de 5 min viola'
);
select throws_ok(
  $$ insert into public.services (organization_id, name, duration_min, sells_single, single_price_cents)
     values ('b1400000-0000-4000-8000-00000000000b', 'Longo', 601, true, 100) $$,
  '23514', null, 'duração acima de 600 min viola'
);
select throws_ok(
  $$ insert into public.services (organization_id, name, duration_min, sells_single, single_price_cents)
     values ('b1400000-0000-4000-8000-00000000000b', 'Negativo', 60, true, -1) $$,
  '23514', null, 'preço avulso negativo viola'
);
select throws_ok(
  $$ insert into public.services (organization_id, name, duration_min, sells_single, single_price_cents)
     values ('b1400000-0000-4000-8000-00000000000b', repeat('x', 81), 60, true, 100) $$,
  '23514', null, 'nome acima de 80 caracteres viola'
);
select throws_ok(
  $$ insert into public.services (organization_id, name, duration_min, sells_single, single_price_cents)
     values ('b1400000-0000-4000-8000-00000000000b', '   ', 60, true, 100) $$,
  '23514', null, 'nome em branco viola'
);
select throws_ok(
  $$ insert into public.services (organization_id, name, duration_min, description, sells_single, single_price_cents)
     values ('b1400000-0000-4000-8000-00000000000b', 'Descrição', 60, repeat('x', 501), true, 100) $$,
  '23514', null, 'descrição acima de 500 caracteres viola'
);
select throws_ok(
  $$ insert into public.services (organization_id, name, duration_min, sells_plan, plan_sessions_per_week)
     values ('b1400000-0000-4000-8000-00000000000b', 'Quinze por semana', 60, true, 15) $$,
  '23514', null, 'mais de 14 atendimentos por semana viola'
);
select throws_ok(
  $$ insert into public.services (organization_id, name, duration_min, sells_single, single_price_cents, vat_mode, vat_rate_bp)
     values ('b1400000-0000-4000-8000-00000000000b', 'Taxa 101%', 60, true, 100, 'rate', 10001) $$,
  '23514', null, 'taxa de IVA acima de 100% viola'
);
select throws_ok(
  $$ insert into public.services (organization_id, name, duration_min, sells_single, single_price_cents, status)
     values ('b1400000-0000-4000-8000-00000000000b', 'Situação', 60, true, 100, 'arquivado') $$,
  '23514', null, 'situação fora da lista viola'
);

-- IVA só existe em Portugal
select lives_ok(
  $$ insert into public.services (organization_id, name, duration_min, sells_single, single_price_cents, vat_mode, vat_rate_bp)
     values ('b1400000-0000-4000-8000-00000000000b', 'Com IVA', 60, true, 15000, 'rate', 2300) $$,
  'clínica PT aceita IVA por taxa'
);
select throws_ok(
  $$ insert into public.services (organization_id, name, duration_min, sells_single, single_price_cents, vat_mode, vat_rate_bp)
     values ('a1400000-0000-4000-8000-00000000000a', 'IVA no Brasil', 60, true, 15000, 'rate', 2300) $$,
  '23514', 'vat_not_applicable', 'clínica BR com IVA é recusada'
);
select throws_ok(
  $$ update public.services set vat_mode = 'exempt', vat_exemption_reason = 'Saúde'
      where id = 'f1400000-0000-4000-8000-0000000000a1' $$,
  '23514', 'vat_not_applicable', 'atualizar serviço BR para isento também é recusado'
);
select lives_ok(
  $$ insert into public.services (organization_id, name, duration_min, sells_single, single_price_cents)
     values ('a1400000-0000-4000-8000-00000000000a', 'Sem IVA no Brasil', 60, true, 15000) $$,
  'clínica BR aceita serviço sem IVA'
);

-- ===========================================================================
-- Chave estrangeira composta: faixa/vigência não aponta para serviço de outra clínica
-- ===========================================================================
select lives_ok(
  $$ insert into public.service_package_tiers (organization_id, service_id, min_qty, unit_price_cents)
     values ('b1400000-0000-4000-8000-00000000000b', 'f1400000-0000-4000-8000-0000000000b1', 5, 13000) $$,
  'faixa do serviço da própria clínica entra'
);
select throws_ok(
  $$ insert into public.service_package_tiers (organization_id, service_id, min_qty, unit_price_cents)
     values ('a1400000-0000-4000-8000-00000000000a', 'f1400000-0000-4000-8000-0000000000b1', 7, 13000) $$,
  '23503', null, 'faixa da clínica A apontando para serviço da clínica B falha'
);
select throws_ok(
  $$ insert into public.service_plan_terms (organization_id, service_id, months, monthly_price_cents)
     values ('a1400000-0000-4000-8000-00000000000a', 'f1400000-0000-4000-8000-0000000000b1', 1, 48000) $$,
  '23503', null, 'vigência da clínica A apontando para serviço da clínica B falha'
);
select throws_ok(
  $$ insert into public.service_package_tiers (organization_id, service_id, min_qty, unit_price_cents)
     values ('b1400000-0000-4000-8000-00000000000b', 'f1400000-0000-4000-8000-0000000000b1', 5, 12000) $$,
  '23505', null, 'duas faixas com a mesma quantidade mínima violam a unicidade'
);
select throws_ok(
  $$ insert into public.service_package_tiers (organization_id, service_id, min_qty, unit_price_cents)
     values ('b1400000-0000-4000-8000-00000000000b', 'f1400000-0000-4000-8000-0000000000b1', 1, 12000) $$,
  '23514', null, 'faixa a partir de 1 atendimento viola (o avulso já é a faixa 1)'
);
select throws_ok(
  $$ insert into public.service_package_tiers (organization_id, service_id, min_qty, unit_price_cents)
     values ('b1400000-0000-4000-8000-00000000000b', 'f1400000-0000-4000-8000-0000000000b1', 10, 0) $$,
  '23514', null, 'faixa com valor zero viola'
);
select throws_ok(
  $$ insert into public.service_plan_terms (organization_id, service_id, months, monthly_price_cents)
     values ('b1400000-0000-4000-8000-00000000000b', 'f1400000-0000-4000-8000-0000000000b1', 13, 48000) $$,
  '23514', null, 'vigência de 13 meses viola'
);
select throws_ok(
  $$ insert into public.service_plan_terms (organization_id, service_id, months, monthly_price_cents)
     values ('b1400000-0000-4000-8000-00000000000b', 'f1400000-0000-4000-8000-0000000000b1', 3, 0) $$,
  '23514', null, 'mensalidade zero viola'
);
select throws_ok(
  $$ update public.service_package_tiers set organization_id = 'a1400000-0000-4000-8000-00000000000a'
      where service_id = 'f1400000-0000-4000-8000-0000000000b1' $$,
  'P0L02', 'immutable_key', 'a faixa não muda de clínica'
);

-- Excluir o serviço leva as faixas e vigências junto
insert into public.service_plan_terms (organization_id, service_id, months, monthly_price_cents)
values ('b1400000-0000-4000-8000-00000000000b', 'f1400000-0000-4000-8000-0000000000b1', 1, 48000);
delete from public.services where id = 'f1400000-0000-4000-8000-0000000000b1';
select is(
  (select count(*)::int from public.service_package_tiers where service_id = 'f1400000-0000-4000-8000-0000000000b1')
  + (select count(*)::int from public.service_plan_terms where service_id = 'f1400000-0000-4000-8000-0000000000b1'),
  0,
  'excluir o serviço exclui faixas e vigências (cascade)'
);

-- ===========================================================================
-- save_service como Administrador de B (1.33: as faixas antigas não são lidas nem apagadas)
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"14000000-0000-4000-8000-000000000003","role":"authenticated"}';

create temp table _ids (k text primary key, id uuid);
grant all on table _ids to authenticated;

insert into _ids
select 'fisio', public.save_service(
  'b1400000-0000-4000-8000-00000000000b',
  '{"name":"Fisioterapia","duration_min":60,"sells_single":true,"sells_package":true,"single_price_cents":15000,
    "package_discount_enabled":true,"vat_mode":"exempt","vat_exemption_reason":"Isento de IVA (saúde)"}'::jsonb,
  '[{"min_qty":5,"unit_price_cents":13000},{"min_qty":10,"unit_price_cents":11000},{"min_qty":20,"unit_price_cents":9000}]'::jsonb,
  '[]'::jsonb,
  '[{"sessions":5,"total_cents":60000,"sort":0}]'::jsonb
);
select is(
  (select count(*)::int from public.service_package_tiers where service_id = (select id from _ids where k = 'fisio')),
  0, 'save_service não grava as faixas da lista (1.33: o pack substitui as faixas)'
);
-- Faixas antigas (guardadas, sem uso): entram direto, para provar que o save_service não as apaga.
insert into public.service_package_tiers (organization_id, service_id, min_qty, unit_price_cents)
select 'b1400000-0000-4000-8000-00000000000b', (select id from _ids where k = 'fisio'), v.q, v.p
  from (values (5, 13000), (10, 11000), (20, 9000)) as v(q, p)
on conflict do nothing;
select is(
  (select status from public.services where id = (select id from _ids where k = 'fisio')),
  'active', 'o serviço novo nasce ativo'
);

select lives_ok(
  $$ select public.save_service(
       'b1400000-0000-4000-8000-00000000000b',
       jsonb_build_object('id', (select id from _ids where k = 'fisio'), 'name', 'Fisioterapia', 'duration_min', 60,
         'sells_single', true, 'sells_package', true, 'single_price_cents', 15000,
         'package_discount_enabled', true, 'vat_mode', 'exempt', 'vat_exemption_reason', 'Isento de IVA (saúde)'),
       '[{"min_qty":5,"unit_price_cents":13000}]'::jsonb, '[]'::jsonb,
       '[{"sessions":5,"total_cents":60000,"sort":0}]'::jsonb,
       p_expected_updated_at => (select updated_at from public.services
                                  where id = (select id from _ids where k = 'fisio'))) $$,
  'save_service de novo, com 1 faixa na lista (ignorada)'
);
select is(
  (select array_agg(min_qty order by min_qty) from public.service_package_tiers
    where service_id = (select id from _ids where k = 'fisio')),
  array[5, 10, 20], 'as faixas antigas continuam como estavam: não são substituídas nem apagadas'
);

-- Erros de regra (cada um não muda nada)
select lives_ok(
  $$ select public.save_service(
       'b1400000-0000-4000-8000-00000000000b',
       jsonb_build_object('id', (select id from _ids where k = 'fisio'), 'name', 'Fisioterapia', 'duration_min', 60,
         'sells_single', true, 'sells_package', true, 'single_price_cents', 15000,
         'package_discount_enabled', true),
       '[{"min_qty":5,"unit_price_cents":13000}]'::jsonb, '[]'::jsonb,
       '[{"sessions":5,"total_cents":60000,"sort":0}]'::jsonb,
       p_expected_updated_at => (select updated_at from public.services
                                  where id = (select id from _ids where k = 'fisio'))) $$,
  'faixas na lista não dão mais erro (tiers_require_discount saiu; a lista é ignorada)'
);
select is(
  (select package_discount_enabled from public.services where id = (select id from _ids where k = 'fisio')),
  false, 'package_discount_enabled é gravado como false, mesmo pedindo true'
);
select throws_ok(
  $$ select public.save_service(
       'b1400000-0000-4000-8000-00000000000b',
       '{"name":"Plano","duration_min":45,"sells_plan":true,"plan_sessions_per_week":2}'::jsonb,
       '[]'::jsonb, '[{"months":3,"monthly_price_cents":45600}]'::jsonb) $$,
  '23514', 'plan_requires_monthly_term', 'plano sem a vigência de 1 mês é recusado'
);
select throws_ok(
  $$ select public.save_service(
       'b1400000-0000-4000-8000-00000000000b',
       '{"name":"Avulso com vigência","duration_min":45,"sells_single":true,"single_price_cents":100}'::jsonb,
       '[]'::jsonb, '[{"months":1,"monthly_price_cents":100}]'::jsonb) $$,
  '23514', 'terms_require_plan', 'vigências num serviço sem plano são recusadas'
);
select throws_ok(
  $$ select public.save_service(
       'b1400000-0000-4000-8000-00000000000b',
       '{"name":"Centavo quebrado","duration_min":45,"sells_single":true,"single_price_cents":150.5}'::jsonb,
       '[]'::jsonb, '[]'::jsonb) $$,
  '22P02', null, 'valor com fração de centavo é recusado'
);
insert into _ids
select 'plano', public.save_service(
  'b1400000-0000-4000-8000-00000000000b',
  '{"name":"Pilates","duration_min":50,"sells_plan":true,"plan_sessions_per_week":2}'::jsonb,
  '[]'::jsonb,
  '[{"months":1,"monthly_price_cents":48000},{"months":3,"monthly_price_cents":45600},{"months":6,"monthly_price_cents":43200}]'::jsonb
);
select is(
  (select count(*)::int from public.service_plan_terms where service_id = (select id from _ids where k = 'plano')),
  3, 'plano com as vigências de 1, 3 e 6 meses'
);
select lives_ok(
  $$ select public.save_service(
       'b1400000-0000-4000-8000-00000000000b',
       jsonb_build_object('id', (select id from _ids where k = 'plano'), 'name', 'Pilates', 'duration_min', 50,
         'sells_plan', true, 'plan_sessions_per_week', 2),
       '[]'::jsonb, '[{"months":1,"monthly_price_cents":48000}]'::jsonb,
       p_expected_updated_at => (select updated_at from public.services
                                  where id = (select id from _ids where k = 'plano'))) $$,
  'save_service troca as vigências'
);
select is(
  (select count(*)::int from public.service_plan_terms where service_id = (select id from _ids where k = 'plano')),
  1, 'as vigências foram substituídas: ficou só a de 1 mês'
);

-- Outra clínica
select throws_ok(
  $$ select public.save_service('a1400000-0000-4000-8000-00000000000a',
       '{"name":"Invasão","duration_min":60,"sells_single":true,"single_price_cents":100}'::jsonb,
       '[]'::jsonb, '[]'::jsonb) $$,
  '42501', null, 'Administrador de B não cria serviço na clínica A'
);
select throws_ok(
  $$ select public.save_service('b1400000-0000-4000-8000-00000000000b',
       '{"id":"f1400000-0000-4000-8000-0000000000a1","name":"Sequestro","duration_min":60,"sells_single":true,"single_price_cents":100}'::jsonb,
       '[]'::jsonb, '[]'::jsonb) $$,
  'P0002', 'service_not_found', 'o id de um serviço de A não é editável como se fosse de B'
);
select is(
  (select name from public.services where id = 'f1400000-0000-4000-8000-0000000000a1'),
  null, 'e B não enxerga o serviço de A'
);
select is(
  (select count(*)::int from public.services), 3,
  'Administrador de B vê só os 3 serviços de B (Com IVA, Fisioterapia, Pilates)'
);
select is(
  (select count(*)::int from public.service_package_tiers where organization_id = 'a1400000-0000-4000-8000-00000000000a'),
  0, 'B não lê faixas de A'
);
reset role;

-- ===========================================================================
-- Profissional de A: lê o catálogo, não grava
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"14000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(
  (select count(*)::int from public.services), 2,
  'Profissional de A lê o catálogo da clínica A (a agenda precisa do preço)'
);
select throws_ok(
  $$ select public.save_service('a1400000-0000-4000-8000-00000000000a',
       '{"name":"Do Profissional","duration_min":60,"sells_single":true,"single_price_cents":100}'::jsonb,
       '[]'::jsonb, '[]'::jsonb) $$,
  '42501', null, 'Profissional não grava serviço (save_service)'
);
select throws_ok(
  $$ insert into public.services (organization_id, name, duration_min, sells_single, single_price_cents)
     values ('a1400000-0000-4000-8000-00000000000a', 'Direto', 60, true, 100) $$,
  '42501', null, 'Profissional não insere direto na tabela'
);
update public.services set single_price_cents = 1 where id = 'f1400000-0000-4000-8000-0000000000a1';
reset role;
select is(
  (select single_price_cents from public.services where id = 'f1400000-0000-4000-8000-0000000000a1'),
  15000::bigint, 'Profissional não altera o preço'
);

-- ===========================================================================
-- Registro de atividades
-- ===========================================================================
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.services' and action = 'insert'
             and organization_id = 'b1400000-0000-4000-8000-00000000000b'
             and after ->> 'name' = 'Fisioterapia'),
  'a criação do serviço aparece em app.audit_log'
);
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.service_package_tiers' and action = 'delete'
             and organization_id = 'b1400000-0000-4000-8000-00000000000b'),
  'a troca de faixas também é registrada'
);

select * from finish();
rollback;
