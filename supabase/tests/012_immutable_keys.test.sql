-- Chaves de tenant imutáveis: nem o dono (postgres) nem service_role mudam
-- organizations.id ou memberships.(id, organization_id, user_id).
begin;
select plan(12);

insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('d0000000-0000-4000-8000-00000000000d', 'Clínica D', 'teste-012-d', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo'),
  ('e0000000-0000-4000-8000-00000000000e', 'Clínica E', 'teste-012-e', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');
insert into auth.users (id, email) values
  ('12000000-0000-4000-8000-000000000001', 'u1@teste012.local'),
  ('12000000-0000-4000-8000-000000000002', 'u2@teste012.local');
insert into public.memberships (id, organization_id, user_id, collaborator_type) values
  ('12100000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-00000000000d',
   '12000000-0000-4000-8000-000000000001', 'administrative');

-- ===== como postgres (dono da tabela) =====
select throws_ok(
  $$ update public.organizations set id = 'f0000000-0000-4000-8000-00000000000f'
      where id = 'd0000000-0000-4000-8000-00000000000d' $$,
  'P0L02', 'immutable_key', 'postgres não muda organizations.id'
);
select throws_ok(
  $$ update public.memberships set id = gen_random_uuid()
      where id = '12100000-0000-4000-8000-000000000001' $$,
  'P0L02', 'immutable_key', 'postgres não muda memberships.id'
);
select throws_ok(
  $$ update public.memberships set organization_id = 'e0000000-0000-4000-8000-00000000000e'
      where id = '12100000-0000-4000-8000-000000000001' $$,
  'P0L02', 'immutable_key', 'postgres não move vínculo para outra clínica'
);
select throws_ok(
  $$ update public.memberships set user_id = '12000000-0000-4000-8000-000000000002'
      where id = '12100000-0000-4000-8000-000000000001' $$,
  'P0L02', 'immutable_key', 'postgres não troca o usuário do vínculo'
);
select lives_ok(
  $$ update public.memberships set status = 'inactive', job_title = 'Recepção'
      where id = '12100000-0000-4000-8000-000000000001' $$,
  'postgres muda colunas comuns do vínculo'
);
select lives_ok(
  $$ update public.organizations set name = 'Clínica D2', id = id
      where id = 'd0000000-0000-4000-8000-00000000000d' $$,
  'postgres muda name (id repetido igual passa)'
);

-- ===== como service_role (ignora RLS, mas não a trava) =====
set local role service_role;
select throws_ok(
  $$ update public.organizations set id = 'f0000000-0000-4000-8000-00000000000f'
      where id = 'd0000000-0000-4000-8000-00000000000d' $$,
  'P0L02', 'immutable_key', 'service_role não muda organizations.id'
);
select throws_ok(
  $$ update public.memberships set id = gen_random_uuid()
      where id = '12100000-0000-4000-8000-000000000001' $$,
  'P0L02', 'immutable_key', 'service_role não muda memberships.id'
);
select throws_ok(
  $$ update public.memberships set organization_id = 'e0000000-0000-4000-8000-00000000000e'
      where id = '12100000-0000-4000-8000-000000000001' $$,
  'P0L02', 'immutable_key', 'service_role não move vínculo para outra clínica'
);
select throws_ok(
  $$ update public.memberships set user_id = '12000000-0000-4000-8000-000000000002'
      where id = '12100000-0000-4000-8000-000000000001' $$,
  'P0L02', 'immutable_key', 'service_role não troca o usuário do vínculo'
);
select lives_ok(
  $$ update public.memberships set status = 'active'
      where id = '12100000-0000-4000-8000-000000000001' $$,
  'service_role muda colunas comuns do vínculo'
);
reset role;

select is(
  (select organization_id::text || '/' || user_id::text from public.memberships
    where id = '12100000-0000-4000-8000-000000000001'),
  'd0000000-0000-4000-8000-00000000000d/12000000-0000-4000-8000-000000000001',
  'vínculo continua na clínica e no usuário originais'
);

select * from finish();
rollback;
