-- Formas de pagamento próprias, nome editável (tarefa 1.4b): chave custom_…, nome obrigatório e
-- único por clínica, permissão conferida antes de ler o país, nada se apaga, isolamento A x B.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(36);

-- Preparação (como postgres): A = BR, B = PT
insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a1310000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-131-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo'),
  ('b1310000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-131-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');

select app.seed_default_roles('a1310000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b1310000-0000-4000-8000-00000000000b');

insert into auth.users (id, email) values
  ('13100000-0000-4000-8000-000000000001', 'ua@teste131.local'),
  ('13100000-0000-4000-8000-000000000002', 'up@teste131.local'),
  ('13100000-0000-4000-8000-000000000003', 'ub@teste131.local');

insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, v.usr, v.ctype, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a1310000-0000-4000-8000-00000000000a'::uuid, '13100000-0000-4000-8000-000000000001'::uuid, 'administrative',      'Administrador(a)'),
    ('a1310000-0000-4000-8000-00000000000a'::uuid, '13100000-0000-4000-8000-000000000002'::uuid, 'health_professional', 'Profissional'),
    ('b1310000-0000-4000-8000-00000000000b'::uuid, '13100000-0000-4000-8000-000000000003'::uuid, 'administrative',      'Administrador(a)')
  ) as v(org, usr, ctype, role_name);

-- Estrutura
select has_column('public', 'org_payment_methods', 'name', 'coluna name existe');
select has_index('public', 'org_payment_methods', 'org_payment_methods_name_unique', 'índice de nome único');
select ok(
  not has_table_privilege('authenticated', 'public.org_payment_methods', 'DELETE')
  and not has_table_privilege('service_role', 'public.org_payment_methods', 'DELETE')
  and not exists (select 1 from pg_policies where schemaname = 'public'
                   and tablename = 'org_payment_methods' and cmd in ('DELETE', 'ALL')),
  'sem privilégio e sem política de delete'
);
select ok(
  has_function_privilege('authenticated', 'app.is_org_payment_method(uuid,text)', 'EXECUTE')
  and has_function_privilege('service_role', 'app.is_org_payment_method(uuid,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'app.is_org_payment_method(uuid,text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'app.guard_payment_method()', 'EXECUTE'),
  'privilégios das funções'
);

-- Administrador de A (BR)
set local role authenticated;
set local request.jwt.claims = '{"sub":"13100000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, name)
     values ('a1310000-0000-4000-8000-00000000000a', 'custom_00000000000000aa', 'Cheque') $$,
  'cria forma própria'
);
select is(
  (select accepted from public.org_payment_methods
    where organization_id = 'a1310000-0000-4000-8000-00000000000a' and method_key = 'custom_00000000000000aa'),
  true, 'forma própria nasce ligada'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, accepted)
     values ('a1310000-0000-4000-8000-00000000000a', 'custom_00000000000000ab', true) $$,
  '23514', null, 'forma própria sem nome é recusada'
);
select throws_ok(
  $$ update public.org_payment_methods set name = null
      where organization_id = 'a1310000-0000-4000-8000-00000000000a' and method_key = 'custom_00000000000000aa' $$,
  '23514', null, 'forma própria não perde o nome'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, name)
     values ('a1310000-0000-4000-8000-00000000000a', 'custom_x', 'Outra') $$,
  '22023', 'invalid_payment_method', 'chave custom_x é recusada'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, name)
     values ('a1310000-0000-4000-8000-00000000000a', 'custom_00000000000000AC', 'Outra') $$,
  '22023', 'invalid_payment_method', 'chave própria só com hexadecimal minúsculo'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, name)
     values ('a1310000-0000-4000-8000-00000000000a', 'mbway', 'Outra') $$,
  '22023', 'invalid_payment_method', 'nome não libera chave de outro país'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, name)
     values ('a1310000-0000-4000-8000-00000000000a', 'custom_00000000000000ad', 'CHEQUE') $$,
  '23505', null, 'nome repetido (outra caixa) recusado na mesma clínica'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, name)
     values ('a1310000-0000-4000-8000-00000000000a', 'pix', 'cheque') $$,
  '23505', null, 'forma do país também não repete o nome'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, name)
     values ('a1310000-0000-4000-8000-00000000000a', 'custom_00000000000000ae', ' Vale ') $$,
  '23514', null, 'nome com espaços nas pontas é recusado'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, name)
     values ('a1310000-0000-4000-8000-00000000000a', 'custom_00000000000000ae', '') $$,
  '23514', null, 'nome vazio é recusado'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, name)
     values ('a1310000-0000-4000-8000-00000000000a', 'custom_00000000000000ae', repeat('a', 41)) $$,
  '23514', null, 'nome com 41 caracteres é recusado'
);
select lives_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, name)
     values ('a1310000-0000-4000-8000-00000000000a', 'pix', 'Pix da casa') $$,
  'forma do país ganha nome'
);
select lives_ok(
  $$ update public.org_payment_methods set name = null
      where organization_id = 'a1310000-0000-4000-8000-00000000000a' and method_key = 'pix' $$,
  'e volta ao nome padrão'
);
select throws_ok(
  $$ delete from public.org_payment_methods
      where organization_id = 'a1310000-0000-4000-8000-00000000000a' $$,
  '42501', null, 'delete não apaga'
);
select ok(app.is_org_payment_method('a1310000-0000-4000-8000-00000000000a', 'custom_00000000000000aa'),
  'própria de A vale para A');
select ok(app.is_org_payment_method('a1310000-0000-4000-8000-00000000000a', 'boleto'),
  'chave do país vale sem linha');
select ok(not app.is_org_payment_method('a1310000-0000-4000-8000-00000000000a', 'mbway'),
  'chave de outro país não vale');
select ok(not app.is_org_payment_method('a1310000-0000-4000-8000-00000000000a', null),
  'chave nula = falso, não nulo');
reset role;

-- Administrador de B (PT)
set local role authenticated;
set local request.jwt.claims = '{"sub":"13100000-0000-4000-8000-000000000003","role":"authenticated"}';
select lives_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, name)
     values ('b1310000-0000-4000-8000-00000000000b', 'custom_00000000000000bb', 'Cheque') $$,
  'o mesmo nome é aceito em outra clínica'
);
select is(
  (select count(*)::int from public.org_payment_methods
    where organization_id = 'a1310000-0000-4000-8000-00000000000a'),
  0, 'B não lê formas de A'
);
select lives_ok(
  $$ update public.org_payment_methods set name = 'Invasão', accepted = false
      where organization_id = 'a1310000-0000-4000-8000-00000000000a' $$,
  'o update de B sobre A não encontra linha'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, name)
     values ('a1310000-0000-4000-8000-00000000000a', 'mbway', 'Invasão') $$,
  '42501', 'insufficient_privilege', 'B em A: recusa antes de ler o país de A'
);
select ok(not app.is_org_payment_method('b1310000-0000-4000-8000-00000000000b', 'custom_00000000000000aa'),
  'própria de A não vale para B');
select ok(not app.is_org_payment_method('a1310000-0000-4000-8000-00000000000a', 'custom_00000000000000aa'),
  'B não descobre as formas de A pela função');
reset role;
select is(
  (select name || ':' || accepted::text from public.org_payment_methods
    where organization_id = 'a1310000-0000-4000-8000-00000000000a' and method_key = 'custom_00000000000000aa'),
  'Cheque:true', 'a forma de A continua como estava'
);
select ok(not app.is_org_payment_method('a1310000-0000-4000-8000-00000000000a', 'custom_00000000000000bb'),
  'própria de B para a clínica A = falso (sem RLS)');

-- Profissional de A: membro sem a permissão. A chave certa e a errada dão o MESMO erro.
set local role authenticated;
set local request.jwt.claims = '{"sub":"13100000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, name)
     values ('a1310000-0000-4000-8000-00000000000a', 'custom_00000000000000af', 'Vale') $$,
  '42501', 'insufficient_privilege', 'membro sem permissão não cria'
);
select throws_ok(
  $$ insert into public.org_payment_methods (organization_id, method_key, accepted)
     values ('a1310000-0000-4000-8000-00000000000a', 'mbway', true) $$,
  '42501', 'insufficient_privilege', 'sem permissão, o erro não depende do país'
);
update public.org_payment_methods set name = 'Mudado'
 where organization_id = 'a1310000-0000-4000-8000-00000000000a';
reset role;
select is(
  (select count(*)::int from public.org_payment_methods
    where organization_id = 'a1310000-0000-4000-8000-00000000000a' and name = 'Mudado'),
  0, 'membro sem permissão não renomeia'
);

-- Registro de atividades
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.org_payment_methods' and action = 'insert'
             and organization_id = 'a1310000-0000-4000-8000-00000000000a'
             and actor_user_id = '13100000-0000-4000-8000-000000000001'
             and after ->> 'name' = 'Cheque'),
  'a criação aparece em app.audit_log'
);
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.org_payment_methods' and action = 'update'
             and organization_id = 'a1310000-0000-4000-8000-00000000000a'
             and 'name' = any (changed_fields)),
  'a mudança de nome aparece com o campo alterado'
);

select * from finish();
rollback;
