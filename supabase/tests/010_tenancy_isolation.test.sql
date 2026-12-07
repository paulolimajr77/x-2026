-- Isolamento entre clínicas: organizations e memberships.
-- Dados próprios (UUIDs fixos deste teste), tudo dentro de begin/rollback.
begin;
select plan(25);

-- Clínicas A e B.
insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a0000000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-010-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo'),
  ('b0000000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-010-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');

-- Usuários: uA (A), uAB (A e B), uB (B), uInactive (inativo em A), uInvited (convidado em A),
-- uMixed (ativo em A, inativo em B), uNone (sem vínculo).
insert into auth.users (id, email) values
  ('10000000-0000-4000-8000-000000000001', 'ua@teste010.local'),
  ('10000000-0000-4000-8000-000000000002', 'uab@teste010.local'),
  ('10000000-0000-4000-8000-000000000003', 'ub@teste010.local'),
  ('10000000-0000-4000-8000-000000000004', 'uinactive@teste010.local'),
  ('10000000-0000-4000-8000-000000000005', 'uinvited@teste010.local'),
  ('10000000-0000-4000-8000-000000000006', 'umixed@teste010.local'),
  ('10000000-0000-4000-8000-000000000007', 'unone@teste010.local');

update public.organizations set max_users = 50; -- limite do plano (1.6): este teste usa mais pessoas que o padrão
insert into public.memberships (organization_id, user_id, collaborator_type, status) values
  ('a0000000-0000-4000-8000-00000000000a', '10000000-0000-4000-8000-000000000001', 'administrative', 'active'),
  ('a0000000-0000-4000-8000-00000000000a', '10000000-0000-4000-8000-000000000002', 'administrative', 'active'),
  ('b0000000-0000-4000-8000-00000000000b', '10000000-0000-4000-8000-000000000002', 'administrative', 'active'),
  ('b0000000-0000-4000-8000-00000000000b', '10000000-0000-4000-8000-000000000003', 'health_professional', 'active'),
  ('a0000000-0000-4000-8000-00000000000a', '10000000-0000-4000-8000-000000000004', 'health_professional', 'inactive'),
  ('a0000000-0000-4000-8000-00000000000a', '10000000-0000-4000-8000-000000000005', 'health_professional', 'invited'),
  ('a0000000-0000-4000-8000-00000000000a', '10000000-0000-4000-8000-000000000006', 'administrative', 'active'),
  ('b0000000-0000-4000-8000-00000000000b', '10000000-0000-4000-8000-000000000006', 'administrative', 'inactive');

-- ===== anon: não vê nada (nem tem privilégio) =====
set local role anon;
select throws_ok(
  $$ select count(*) from public.organizations $$,
  '42501', null,
  'anon não lê organizations'
);
select throws_ok(
  $$ select count(*) from public.memberships $$,
  '42501', null,
  'anon não lê memberships'
);
reset role;

-- ===== uA: só A =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}';

select results_eq(
  $$ select id from public.organizations order by id $$,
  $$ values ('a0000000-0000-4000-8000-00000000000a'::uuid) $$,
  'uA vê só a clínica A'
);
select is_empty(
  $$ select 1 from public.memberships where organization_id <> 'a0000000-0000-4000-8000-00000000000a' $$,
  'uA não vê nenhum vínculo de B'
);
-- Sem "Ver equipe" (1.32-J2) cada um lê só o próprio vínculo; nunca os de outra clínica.
select is(
  (select count(*)::int from public.memberships),
  1,
  'uA (sem Ver equipe) vê só o próprio vínculo de A'
);
select is_empty(
  $$ select 1 from public.organizations where id = 'b0000000-0000-4000-8000-00000000000b'
     union all
     select 1 from public.organizations o
      where exists (select 1 from public.memberships m
                     where m.organization_id = 'b0000000-0000-4000-8000-00000000000b') $$,
  'uA não alcança B nem por filtro direto, nem por subconsulta/UNION'
);
select is_empty(
  $$ select m.user_id from public.memberships m
      where m.user_id = '10000000-0000-4000-8000-000000000003' $$,
  'uA não vê o vínculo de uB (que só é membro de B)'
);

-- Escrita: authenticated não insere, altera nem apaga.
select throws_ok(
  $$ insert into public.organizations (name, slug, country, currency, locale, timezone)
     values ('Invasora', 'invasora', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo') $$,
  '42501', null,
  'uA não insere em organizations'
);
select throws_ok(
  $$ update public.organizations set name = 'x' where id = 'a0000000-0000-4000-8000-00000000000a' $$,
  '42501', null,
  'uA não altera organizations'
);
select throws_ok(
  $$ delete from public.organizations where id = 'a0000000-0000-4000-8000-00000000000a' $$,
  '42501', null,
  'uA não apaga organizations'
);
select throws_ok(
  $$ insert into public.memberships (organization_id, user_id, collaborator_type)
     values ('b0000000-0000-4000-8000-00000000000b', '10000000-0000-4000-8000-000000000001', 'administrative') $$,
  '42501', null,
  'uA não se insere em memberships de B'
);
select throws_ok(
  $$ update public.memberships set status = 'active' where user_id = '10000000-0000-4000-8000-000000000004' $$,
  '42501', null,
  'uA não altera memberships'
);
select throws_ok(
  $$ delete from public.memberships where user_id = '10000000-0000-4000-8000-000000000002' $$,
  '42501', null,
  'uA não apaga memberships'
);
reset role;

-- ===== uAB: A e B =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}';
select results_eq(
  $$ select id from public.organizations order by id $$,
  $$ values ('a0000000-0000-4000-8000-00000000000a'::uuid), ('b0000000-0000-4000-8000-00000000000b'::uuid) $$,
  'uAB vê A e B'
);
select is(
  (select count(*)::int from public.memberships),
  2,
  'uAB (sem Ver equipe) vê o próprio vínculo em A e em B'
);
reset role;

-- ===== uB: só B =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated"}';
select results_eq(
  $$ select id from public.organizations $$,
  $$ values ('b0000000-0000-4000-8000-00000000000b'::uuid) $$,
  'uB vê só B'
);
select is_empty(
  $$ select 1 from public.memberships where organization_id = 'a0000000-0000-4000-8000-00000000000a' $$,
  'uB não vê vínculos de A'
);
reset role;

-- ===== membro inativo de A: zero =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is_empty($$ select 1 from public.organizations $$, 'inativo vê zero clínicas');
select is_empty($$ select 1 from public.memberships $$, 'inativo vê zero vínculos (nem o próprio)');
reset role;

-- ===== convidado de A: zero =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000005","role":"authenticated"}';
select is_empty($$ select 1 from public.organizations $$, 'convidado vê zero clínicas');
select is_empty($$ select 1 from public.memberships $$, 'convidado vê zero vínculos');
reset role;

-- ===== ativo em A, inativo em B: só A =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000006","role":"authenticated"}';
select results_eq(
  $$ select id from public.organizations $$,
  $$ values ('a0000000-0000-4000-8000-00000000000a'::uuid) $$,
  'uMixed vê só A (vínculo com B está inativo)'
);
select is_empty(
  $$ select 1 from public.memberships where organization_id = 'b0000000-0000-4000-8000-00000000000b' $$,
  'uMixed não vê vínculos de B'
);
reset role;

-- ===== sem vínculo e sem claims: zero =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000007","role":"authenticated"}';
select is_empty($$ select 1 from public.organizations $$, 'usuário sem vínculo vê zero clínicas');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select is_empty($$ select 1 from public.organizations $$, 'authenticated sem sub vê zero clínicas');
reset role;

select * from finish();
rollback;
