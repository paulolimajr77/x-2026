-- Formas de pagamento (public.org_payment_methods + app.country_payment_methods):
-- lista por país no banco, gatilho que recusa chave de outro país, escrita só com
-- clinic_settings.payment_methods_edit, leitura por membro, isolamento A x B, registro.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(35);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = BR, B = PT
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a1300000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-130-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo'),
  ('b1300000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-130-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');

select app.seed_default_roles('a1300000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b1300000-0000-4000-8000-00000000000b');

insert into auth.users (id, email) values
  ('13000000-0000-4000-8000-000000000001', 'ua@teste130.local'),
  ('13000000-0000-4000-8000-000000000002', 'up@teste130.local'),
  ('13000000-0000-4000-8000-000000000003', 'ub@teste130.local');

insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, v.usr, v.ctype, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a1300000-0000-4000-8000-00000000000a'::uuid, '13000000-0000-4000-8000-000000000001'::uuid, 'administrative',      'Administrador(a)'),
    ('a1300000-0000-4000-8000-00000000000a'::uuid, '13000000-0000-4000-8000-000000000002'::uuid, 'health_professional', 'Profissional'),
    ('b1300000-0000-4000-8000-00000000000b'::uuid, '13000000-0000-4000-8000-000000000003'::uuid, 'administrative',      'Administrador(a)')
  ) as v(org, usr, ctype, role_name);

-- ===========================================================================
-- Estrutura e privilégios
-- ===========================================================================
select has_table('public', 'org_payment_methods', 'org_payment_methods existe');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.org_payment_methods'::regclass),
  'org_payment_methods tem RLS ligado'
);
select has_trigger('public', 'org_payment_methods', 'audit_row_change', 'tem o gatilho de registro');
select has_trigger('public', 'org_payment_methods', 'zz_guard_immutable_keys', 'tem a guarda de chaves');
select ok(
  has_table_privilege('authenticated', 'public.org_payment_methods', 'SELECT')
  and has_table_privilege('authenticated', 'public.org_payment_methods', 'INSERT')
  and has_table_privilege('authenticated', 'public.org_payment_methods', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.org_payment_methods', 'DELETE')
  and not has_table_privilege('anon', 'public.org_payment_methods', 'SELECT'),
  'authenticated lê, insere e atualiza; não apaga; anon nada'
);

-- ===========================================================================
-- Listas por país no banco
-- ===========================================================================
select is(
  app.country_payment_methods('BR'),
  array['pix','cash','debit_card','credit_card','boleto','bank_transfer','wallet_link','wellhub','totalpass','other']::text[],
  'lista do BR'
);
select is(
  app.country_payment_methods('PT'),
  array['mbway','multibanco','cash','debit_card','credit_card','sepa_transfer','wallet_link','other']::text[],
  'lista de PT'
);
select is(app.country_payment_methods('XX'), '{}'::text[], 'país desconhecido: lista vazia');
select ok(
  (select p.provolatile = 'i' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' and p.proname = 'country_payment_methods'),
  'a função é immutable'
);

-- ===========================================================================
-- Gatilho (como postgres): chave de outro país é recusada
-- ===========================================================================
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, accepted)
     values ('b1300000-0000-4000-8000-00000000000b', 'pix', true) $$,
  '22023', 'invalid_payment_method', 'clínica PT não grava pix'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, accepted)
     values ('a1300000-0000-4000-8000-00000000000a', 'mbway', false) $$,
  '22023', 'invalid_payment_method', 'clínica BR não grava mbway'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, accepted)
     values ('a1300000-0000-4000-8000-00000000000a', 'inventada', false) $$,
  '22023', 'invalid_payment_method', 'chave inventada é recusada'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, accepted)
     values ('a1300000-0000-4000-8000-00000000000a', 'pix', null) $$,
  '23502', null, 'accepted é obrigatório'
);

-- ===========================================================================
-- Administrador de A (BR): grava, atualiza, não apaga
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"13000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, accepted)
     values ('a1300000-0000-4000-8000-00000000000a', 'boleto', false) $$,
  'Administrador de A remove boleto'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, accepted)
     values ('a1300000-0000-4000-8000-00000000000a', 'mbway', false) $$,
  '22023', 'invalid_payment_method', 'Administrador de A não grava forma de PT'
);
select lives_ok(
  $$ update public.org_payment_methods set accepted = true
      where organization_id = 'a1300000-0000-4000-8000-00000000000a' and method_key = 'boleto' $$,
  'Administrador de A aceita boleto de novo'
);
select is(
  (select accepted from public.org_payment_methods
    where organization_id = 'a1300000-0000-4000-8000-00000000000a' and method_key = 'boleto'),
  true, 'a linha ficou aceita'
);
update public.org_payment_methods set accepted = false
 where organization_id = 'a1300000-0000-4000-8000-00000000000a' and method_key = 'boleto';
select throws_ok(
  $$ update public.org_payment_methods set method_key = 'pix'
      where organization_id = 'a1300000-0000-4000-8000-00000000000a' and method_key = 'boleto' $$,
  'P0L02', 'immutable_key', 'a chave da forma não muda'
);
select throws_ok(
  $$ update public.org_payment_methods set organization_id = 'b1300000-0000-4000-8000-00000000000b'
      where organization_id = 'a1300000-0000-4000-8000-00000000000a' and method_key = 'boleto' $$,
  '42501', null, 'a linha não muda de clínica (o gatilho recusa antes da guarda de chaves)'
);
select throws_ok(
  $$ delete from public.org_payment_methods
      where organization_id = 'a1300000-0000-4000-8000-00000000000a' $$,
  '42501', null, 'o app não apaga linhas'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, accepted)
     values ('b1300000-0000-4000-8000-00000000000b', 'cash', false) $$,
  '42501', null, 'Administrador de A não grava na clínica B'
);
reset role;

-- ===========================================================================
-- Profissional de A: lê, não grava
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"13000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(
  (select count(*)::int from public.org_payment_methods
    where organization_id = 'a1300000-0000-4000-8000-00000000000a'),
  1, 'Profissional de A lê as formas da clínica'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, accepted)
     values ('a1300000-0000-4000-8000-00000000000a', 'pix', false) $$,
  '42501', null, 'Profissional não insere'
);
select lives_ok(
  $$ update public.org_payment_methods set accepted = true
      where organization_id = 'a1300000-0000-4000-8000-00000000000a' and method_key = 'boleto' $$,
  'o update do Profissional não dá erro, só não encontra linha'
);
reset role;
select is(
  (select accepted from public.org_payment_methods
    where organization_id = 'a1300000-0000-4000-8000-00000000000a' and method_key = 'boleto'),
  false, 'Profissional não altera as formas'
);

-- ===========================================================================
-- Isolamento: Administrador de B (PT)
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"13000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is(
  (select count(*)::int from public.org_payment_methods), 0,
  'membro de B não lê as linhas de A'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, accepted)
     values ('a1300000-0000-4000-8000-00000000000a', 'cash', false) $$,
  '42501', null, 'membro de B não grava na clínica A'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, accepted)
     values ('a1300000-0000-4000-8000-00000000000a', 'mbway', false) $$,
  '42501', null, 'B inserindo em A com chave inválida para A recebe 42501, sem revelar o país de A'
);
select lives_ok(
  $$ update public.org_payment_methods set accepted = true
      where organization_id = 'a1300000-0000-4000-8000-00000000000a' $$,
  'o update de B sobre A não dá erro, só não encontra linha'
);
select lives_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, accepted)
     values ('b1300000-0000-4000-8000-00000000000b', 'mbway', false) $$,
  'Administrador de B remove MB WAY'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, accepted)
     values ('b1300000-0000-4000-8000-00000000000b', 'pix', false) $$,
  '22023', 'invalid_payment_method', 'Administrador de B não grava pix'
);
reset role;
select is(
  (select accepted from public.org_payment_methods
    where organization_id = 'a1300000-0000-4000-8000-00000000000a' and method_key = 'boleto'),
  false, 'a linha de A continua como estava'
);

-- ===========================================================================
-- Sem sessão (anon) não lê
-- ===========================================================================
set local role anon;
select throws_ok(
  $$ select count(*) from public.org_payment_methods $$,
  '42501', null, 'anon não lê org_payment_methods'
);
reset role;

-- ===========================================================================
-- Registro de atividades
-- ===========================================================================
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.org_payment_methods' and action = 'insert'
             and organization_id = 'a1300000-0000-4000-8000-00000000000a'
             and actor_user_id = '13000000-0000-4000-8000-000000000001'
             and after ->> 'method_key' = 'boleto'),
  'a remoção do boleto aparece em app.audit_log'
);
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.org_payment_methods' and action = 'update'
             and organization_id = 'a1300000-0000-4000-8000-00000000000a'
             and 'accepted' = any (changed_fields)),
  'a mudança de aceito aparece com os campos alterados'
);

select * from finish();
rollback;
