-- Pacientes (tarefa 1.10): public.patients, lead_channels, insurances e as funções
-- find_patients_by_phone e search_patient_labels. Cobre: isolamento A x B, chaves estrangeiras
-- compostas, restrições, arquivamento só com patients.archive, padrões semeados por país,
-- permissão das funções e registro de atividades.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(93);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Brasil, B = Portugal
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a1900000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-190-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 10),
  ('b1900000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-190-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 10);

select app.seed_default_roles('a1900000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b1900000-0000-4000-8000-00000000000b');

insert into auth.users (id, email) values
  ('19000000-0000-4000-8000-000000000001', 'admin.a@teste190.local'),
  ('19000000-0000-4000-8000-000000000002', 'prof.a@teste190.local'),
  ('19000000-0000-4000-8000-000000000003', 'admin.b@teste190.local'),
  ('19000000-0000-4000-8000-000000000004', 'nada.a@teste190.local'),
  ('19000000-0000-4000-8000-000000000005', 'agenda.a@teste190.local'),
  ('19000000-0000-4000-8000-000000000006', 'cadastra.a@teste190.local');

insert into public.roles (id, organization_id, name) values
  ('c1900000-0000-4000-8000-000000000001', 'a1900000-0000-4000-8000-00000000000a', 'Sem acesso'),
  ('c1900000-0000-4000-8000-000000000002', 'a1900000-0000-4000-8000-00000000000a', 'Só agenda'),
  ('c1900000-0000-4000-8000-000000000003', 'a1900000-0000-4000-8000-00000000000a', 'Só cadastra');
insert into public.role_permissions (role_id, organization_id, permission_key, scope) values
  ('c1900000-0000-4000-8000-000000000003', 'a1900000-0000-4000-8000-00000000000a', 'patients.view', 'team');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('c1900000-0000-4000-8000-000000000003', 'a1900000-0000-4000-8000-00000000000a', 'patients.create');
insert into public.role_permissions (role_id, organization_id, permission_key, scope) values
  ('c1900000-0000-4000-8000-000000000002', 'a1900000-0000-4000-8000-00000000000a', 'agenda.view', 'own'),
  ('c1900000-0000-4000-8000-000000000002', 'a1900000-0000-4000-8000-00000000000a', 'agenda.create', 'own');

insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, v.usr,
       case when v.role_name = 'Profissional' then 'health_professional' else 'administrative' end, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a1900000-0000-4000-8000-00000000000a'::uuid, '19000000-0000-4000-8000-000000000001'::uuid, 'Administrador(a)'),
    ('a1900000-0000-4000-8000-00000000000a'::uuid, '19000000-0000-4000-8000-000000000002'::uuid, 'Profissional'),
    ('b1900000-0000-4000-8000-00000000000b'::uuid, '19000000-0000-4000-8000-000000000003'::uuid, 'Administrador(a)'),
    ('a1900000-0000-4000-8000-00000000000a'::uuid, '19000000-0000-4000-8000-000000000004'::uuid, 'Sem acesso'),
    ('a1900000-0000-4000-8000-00000000000a'::uuid, '19000000-0000-4000-8000-000000000005'::uuid, 'Só agenda'),
    ('a1900000-0000-4000-8000-00000000000a'::uuid, '19000000-0000-4000-8000-000000000006'::uuid, 'Só cadastra')
  ) as v(org, usr, role_name);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '19000000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

-- Um paciente da clínica B (alvo do isolamento) e um da clínica A.
insert into public.patients (id, organization_id, full_name, phone_e164) values
  ('f1900000-0000-4000-8000-0000000000b1', 'b1900000-0000-4000-8000-00000000000b', 'Paciente de B', '+351912345678'),
  ('f1900000-0000-4000-8000-0000000000a1', 'a1900000-0000-4000-8000-00000000000a', 'Ana Souza', '+5511961234567');

-- ===========================================================================
-- Estrutura
-- ===========================================================================
select has_table('public', 'patients', 'patients existe');
select has_table('public', 'lead_channels', 'lead_channels existe');
select has_table('public', 'insurances', 'insurances existe');
select ok(
  (select bool_and(relrowsecurity) from pg_class
    where oid in ('public.patients'::regclass, 'public.lead_channels'::regclass, 'public.insurances'::regclass)),
  'as três tabelas têm RLS ligado'
);
select ok(
  (select count(*) = 3 from pg_trigger
    where tgname = 'audit_row_change'
      and tgrelid in ('public.patients'::regclass, 'public.lead_channels'::regclass, 'public.insurances'::regclass)),
  'as três tabelas têm o gatilho de registro'
);
select ok(
  (select count(*) = 3 from pg_trigger
    where tgname = 'zz_guard_immutable_keys'
      and tgrelid in ('public.patients'::regclass, 'public.lead_channels'::regclass, 'public.insurances'::regclass)),
  'as três tabelas têm a guarda de chaves'
);
select ok(
  not has_table_privilege('anon', 'public.patients', 'SELECT')
  and not has_table_privilege('anon', 'public.lead_channels', 'SELECT')
  and not has_table_privilege('anon', 'public.insurances', 'SELECT')
  and has_table_privilege('authenticated', 'public.patients', 'SELECT, INSERT, UPDATE')
  and not has_table_privilege('authenticated', 'public.patients', 'DELETE')
  and not has_table_privilege('authenticated', 'public.lead_channels', 'DELETE')
  and not has_table_privilege('authenticated', 'public.insurances', 'DELETE'),
  'anon não lê; ninguém do app apaga'
);
select ok(
  exists (select 1 from pg_extension e join pg_namespace n on n.oid = e.extnamespace
           where e.extname = 'pg_trgm' and n.nspname = 'extensions'),
  'pg_trgm no esquema extensions'
);
select has_index('public', 'patients', 'patients_org_phone_idx', 'índice por telefone');
select has_index('public', 'patients', 'patients_org_tax_id_idx', 'índice por documento');
select has_index('public', 'patients', 'patients_name_trgm_idx', 'índice trigram no nome');

-- ===========================================================================
-- Padrões semeados
-- ===========================================================================
select results_eq(
  $$ select default_key from public.lead_channels
      where organization_id = 'b1900000-0000-4000-8000-00000000000b' order by default_key $$,
  $$ values ('automation'), ('facebook'), ('google'), ('instagram'), ('phone'), ('referral'), ('website'), ('whatsapp') $$,
  'clínica nova tem os 8 canais padrão'
);
select is((select count(*)::int from public.insurances where organization_id = 'b1900000-0000-4000-8000-00000000000b'),
  8, 'clínica PT nova tem 8 convênios');
select is((select count(*)::int from public.insurances where organization_id = 'a1900000-0000-4000-8000-00000000000a'),
  16, 'clínica BR nova tem 16 convênios');
update public.insurances set name = 'Amil renomeada'
 where organization_id = 'a1900000-0000-4000-8000-00000000000a' and name = 'Amil';
select app.seed_clinic_defaults('a1900000-0000-4000-8000-00000000000a');
select ok(
  (select count(*) = 16 from public.insurances where organization_id = 'a1900000-0000-4000-8000-00000000000a')
  and (select count(*) = 8 from public.lead_channels where organization_id = 'a1900000-0000-4000-8000-00000000000a'),
  'semear de novo não duplica nem devolve o convênio renomeado'
);

-- ===========================================================================
-- Restrições (como postgres)
-- ===========================================================================
select throws_ok(
  $$ insert into public.patients (organization_id, full_name, phone_e164)
     values ('a1900000-0000-4000-8000-00000000000a', 'Fora do formato', '11961234567') $$,
  '23514', null, 'telefone fora do formato E.164 viola'
);
select throws_ok(
  $$ insert into public.patients (organization_id, full_name)
     values ('a1900000-0000-4000-8000-00000000000a', '   ') $$,
  '23514', null, 'nome em branco viola'
);
select throws_ok(
  $$ update public.patients set responsible_patient_id = id, responsible_relationship = 'other'
      where id = 'f1900000-0000-4000-8000-0000000000a1' $$,
  '23514', null, 'ninguém é responsável por si mesmo'
);
select throws_ok(
  $$ insert into public.patients (organization_id, full_name, birth_date)
     values ('a1900000-0000-4000-8000-00000000000a', 'Do futuro',
             (now() at time zone 'America/Sao_Paulo')::date + 1) $$,
  '23514', 'invalid_birth_date', 'nascimento no futuro (fuso da clínica) é recusado'
);
select throws_ok(
  $$ insert into public.patients (organization_id, full_name, birth_date)
     values ('a1900000-0000-4000-8000-00000000000a', 'Antigo', '1899-12-31') $$,
  '23514', 'invalid_birth_date', 'nascimento antes de 1900 é recusado'
);
select lives_ok(
  $$ insert into public.patients (organization_id, full_name, birth_date)
     values ('a1900000-0000-4000-8000-00000000000a', 'Nasceu hoje',
             (now() at time zone 'America/Sao_Paulo')::date) $$,
  'nascimento hoje (no fuso da clínica) entra, e o telefone pode faltar (importação)'
);
select throws_ok(
  $$ insert into public.lead_channels (organization_id, default_key, name)
     values ('a1900000-0000-4000-8000-00000000000a', null, null) $$,
  '23514', null, 'canal sem chave padrão e sem nome viola'
);
select throws_ok(
  $$ insert into public.insurances (organization_id, name)
     values ('b1900000-0000-4000-8000-00000000000b', 'adse') $$,
  '23505', null, 'convênio repetido (sem olhar maiúsculas) viola'
);

-- ===========================================================================
-- Chave estrangeira composta: nada da clínica A aponta para a clínica B
-- ===========================================================================
select throws_ok(
  $$ update public.patients set insurance_id =
       (select id from public.insurances where organization_id = 'b1900000-0000-4000-8000-00000000000b' limit 1)
      where id = 'f1900000-0000-4000-8000-0000000000a1' $$,
  '23503', null, 'paciente de A com convênio de B falha'
);
select throws_ok(
  $$ update public.patients set origin_channel_id =
       (select id from public.lead_channels where organization_id = 'b1900000-0000-4000-8000-00000000000b' limit 1)
      where id = 'f1900000-0000-4000-8000-0000000000a1' $$,
  '23503', null, 'paciente de A com canal de origem de B falha'
);
select throws_ok(
  $$ update public.patients set responsible_patient_id = 'f1900000-0000-4000-8000-0000000000b1',
       responsible_relationship = 'other'
      where id = 'f1900000-0000-4000-8000-0000000000a1' $$,
  '23503', null, 'paciente de A com responsável de B falha'
);
select throws_ok(
  $$ update public.patients set referred_by_patient_id = 'f1900000-0000-4000-8000-0000000000b1'
      where id = 'f1900000-0000-4000-8000-0000000000a1' $$,
  '23503', null, 'paciente de A indicado por paciente de B falha'
);
select throws_ok(
  $$ update public.patients set organization_id = 'b1900000-0000-4000-8000-00000000000b'
      where id = 'f1900000-0000-4000-8000-0000000000a1' $$,
  'P0L02', 'immutable_key', 'paciente não muda de clínica'
);

-- ===========================================================================
-- Responsável: um nível só; responsável e parentesco juntos (como postgres)
-- ===========================================================================
select lives_ok(
  $$ insert into public.patients (id, organization_id, full_name, responsible_patient_id, responsible_relationship) values
       ('f1900000-0000-4000-8000-0000000000d1', 'a1900000-0000-4000-8000-00000000000a', 'Titular Um', null, null),
       ('f1900000-0000-4000-8000-0000000000d2', 'a1900000-0000-4000-8000-00000000000a', 'Filho Um',
        'f1900000-0000-4000-8000-0000000000d1', 'parent'),
       ('f1900000-0000-4000-8000-0000000000d3', 'a1900000-0000-4000-8000-00000000000a', 'Titular Dois', null, null) $$,
  'titular e dependente entram, até no mesmo envio'
);
select throws_ok(
  $$ insert into public.patients (organization_id, full_name, responsible_patient_id, responsible_relationship)
     values ('a1900000-0000-4000-8000-00000000000a', 'Neto', 'f1900000-0000-4000-8000-0000000000d2', 'parent') $$,
  '23514', 'responsible_is_dependent', 'dependente não é responsável de ninguém'
);
select throws_ok(
  $$ update public.patients set responsible_patient_id = 'f1900000-0000-4000-8000-0000000000d3',
       responsible_relationship = 'spouse'
      where id = 'f1900000-0000-4000-8000-0000000000d1' $$,
  '23514', 'patient_has_dependents', 'quem tem dependentes não vira dependente'
);
select throws_ok(
  $$ insert into public.patients (id, organization_id, full_name, responsible_patient_id, responsible_relationship) values
       ('f1900000-0000-4000-8000-0000000000e1', 'a1900000-0000-4000-8000-00000000000a', 'Ciclo Um',
        'f1900000-0000-4000-8000-0000000000e2', 'other'),
       ('f1900000-0000-4000-8000-0000000000e2', 'a1900000-0000-4000-8000-00000000000a', 'Ciclo Dois',
        'f1900000-0000-4000-8000-0000000000e1', 'other') $$,
  '23514', 'responsible_is_dependent', 'duas linhas que se apontam no mesmo envio são recusadas'
);
select lives_ok(
  $$ update public.patients set responsible_patient_id = 'f1900000-0000-4000-8000-0000000000d3'
      where id = 'f1900000-0000-4000-8000-0000000000d2' $$,
  'trocar o responsável por outro titular vale'
);
select throws_ok(
  $$ insert into public.patients (organization_id, full_name, responsible_patient_id)
     values ('a1900000-0000-4000-8000-00000000000a', 'Sem parentesco', 'f1900000-0000-4000-8000-0000000000d1') $$,
  '23514', null, 'responsável sem parentesco viola'
);
select throws_ok(
  $$ insert into public.patients (organization_id, full_name, responsible_relationship)
     values ('a1900000-0000-4000-8000-00000000000a', 'Sem responsável', 'parent') $$,
  '23514', null, 'parentesco sem responsável viola'
);
select throws_ok(
  $$ update public.patients set referred_by_patient_id = id
      where id = 'f1900000-0000-4000-8000-0000000000d1' $$,
  '23514', null, 'ninguém se indica'
);

-- ===========================================================================
-- Administrador de A
-- ===========================================================================
set local role authenticated;
select pg_temp.act_as('1');

select lives_ok(
  $$ insert into public.patients (id, organization_id, full_name, phone_e164, responsible_patient_id, responsible_relationship, created_by)
     values ('f1900000-0000-4000-8000-0000000000a2', 'a1900000-0000-4000-8000-00000000000a', 'Bruno Souza',
             '+5511961234567', 'f1900000-0000-4000-8000-0000000000a1', 'parent',
             '19000000-0000-4000-8000-000000000003') $$,
  'administrador cadastra dependente'
);
select is(
  (select created_by from public.patients where id = 'f1900000-0000-4000-8000-0000000000a2'),
  '19000000-0000-4000-8000-000000000001'::uuid, 'quem criou é o usuário da sessão, não o que veio no envio'
);
select is(
  (select count(*)::int from public.patients where organization_id = 'b1900000-0000-4000-8000-00000000000b'),
  0, 'A não lê paciente de B'
);
select throws_ok(
  $$ insert into public.patients (organization_id, full_name)
     values ('b1900000-0000-4000-8000-00000000000b', 'Intruso') $$,
  '42501', null, 'A não grava paciente em B'
);
update public.patients set full_name = 'Trocado' where id = 'f1900000-0000-4000-8000-0000000000b1';
update public.insurances set name = 'Trocado' where organization_id = 'b1900000-0000-4000-8000-00000000000b';
select throws_ok(
  $$ insert into public.insurances (organization_id, name)
     values ('b1900000-0000-4000-8000-00000000000b', 'Intruso') $$,
  '42501', null, 'A não grava convênio em B'
);
select throws_ok(
  $$ insert into public.lead_channels (organization_id, name)
     values ('b1900000-0000-4000-8000-00000000000b', 'Intruso') $$,
  '42501', null, 'A não grava canal em B'
);
select is(
  (select count(*)::int from public.lead_channels) + (select count(*)::int from public.insurances),
  24, 'A só vê os canais e convênios da clínica A'
);
select lives_ok(
  $$ insert into public.lead_channels (organization_id, name)
     values ('a1900000-0000-4000-8000-00000000000a', 'Panfleto') $$,
  'administrador cria canal de origem'
);
select throws_ok(
  $$ insert into public.lead_channels (organization_id, default_key)
     values ('a1900000-0000-4000-8000-00000000000a', 'whatsapp') $$,
  '42501', null, 'o app não cria canal padrão'
);
select throws_ok(
  $$ update public.lead_channels set default_key = null, name = 'Zap'
      where organization_id = 'a1900000-0000-4000-8000-00000000000a' and default_key = 'whatsapp' $$,
  'P0L02', 'immutable_key', 'canal padrão não vira canal próprio'
);
select throws_ok(
  $$ delete from public.patients where id = 'f1900000-0000-4000-8000-0000000000a2' $$,
  '42501', null, 'paciente não se apaga'
);
select results_eq(
  $$ select full_name, responsible_patient_id
       from public.find_patients_by_phone('a1900000-0000-4000-8000-00000000000a', '+5511961234567') $$,
  $$ values ('Ana Souza'::text, null::uuid),
            ('Bruno Souza'::text, 'f1900000-0000-4000-8000-0000000000a1'::uuid) $$,
  'número compartilhado devolve os 2, o responsável primeiro'
);
select is(
  (select count(*)::int from public.find_patients_by_phone('b1900000-0000-4000-8000-00000000000b', '+351912345678')),
  0, 'busca por telefone não alcança a clínica B'
);
update public.lead_channels set archived_at = now() where organization_id = 'b1900000-0000-4000-8000-00000000000b';
reset role;
select is(
  (select count(*)::int from public.lead_channels
    where organization_id = 'b1900000-0000-4000-8000-00000000000b' and archived_at is not null),
  0, 'A não altera canal de B'
);
select is(
  (select full_name from public.patients where id = 'f1900000-0000-4000-8000-0000000000b1'),
  'Paciente de B', 'A não altera paciente de B'
);
select is(
  (select count(*)::int from public.insurances where name = 'Trocado'),
  0, 'A não altera convênio de B'
);

-- ===========================================================================
-- Profissional de A (cria e edita; não arquiva; não gerencia as listas)
-- ===========================================================================
set local role authenticated;
select pg_temp.act_as('2');

select lives_ok(
  $$ insert into public.patients (id, organization_id, full_name)
     values ('f1900000-0000-4000-8000-0000000000a3', 'a1900000-0000-4000-8000-00000000000a', 'Carla Arquivo') $$,
  'Profissional cadastra paciente'
);
select lives_ok(
  $$ update public.patients set occupation = 'Professora' where id = 'f1900000-0000-4000-8000-0000000000a3' $$,
  'Profissional edita paciente'
);
select throws_ok(
  $$ update public.patients set archived_at = now() where id = 'f1900000-0000-4000-8000-0000000000a3' $$,
  '42501', 'forbidden_column', 'Profissional não arquiva'
);
select throws_ok(
  $$ insert into public.patients (organization_id, full_name, archived_at)
     values ('a1900000-0000-4000-8000-00000000000a', 'Já arquivado', now()) $$,
  '42501', 'forbidden_column', 'Profissional não cadastra já arquivado'
);
select throws_ok(
  $$ insert into public.insurances (organization_id, name)
     values ('a1900000-0000-4000-8000-00000000000a', 'Do Profissional') $$,
  '42501', null, 'Profissional não cria convênio'
);
update public.lead_channels set archived_at = now() where organization_id = 'a1900000-0000-4000-8000-00000000000a';
select is(
  (select count(*)::int from public.lead_channels where archived_at is null),
  9, 'Profissional lê os canais e não os altera'
);

-- ===========================================================================
-- Arquivar (administrador de A) e rótulos para a agenda
-- ===========================================================================
select pg_temp.act_as('1');
select lives_ok(
  $$ update public.patients set archived_at = now() where id = 'f1900000-0000-4000-8000-0000000000a3' $$,
  'administrador arquiva'
);
select pg_temp.act_as('2');
select throws_ok(
  $$ update public.patients set archived_at = null where id = 'f1900000-0000-4000-8000-0000000000a3' $$,
  '42501', 'forbidden_column', 'Profissional não desarquiva'
);

select pg_temp.act_as('5');
select is((select count(*)::int from public.patients), 0, 'quem só tem agenda não lê a tabela');
select results_eq(
  $$ select full_name, phone_last4
       from public.search_patient_labels('a1900000-0000-4000-8000-00000000000a', 'souza') $$,
  $$ values ('Ana Souza'::text, '4567'::text), ('Bruno Souza'::text, '4567'::text) $$,
  'quem agenda acha o paciente pelo nome, só com o final do telefone'
);
select is(
  (select count(*)::int from public.search_patient_labels('a1900000-0000-4000-8000-00000000000a', 'Carla')),
  0, 'arquivado não aparece'
);
select is(
  (select count(*)::int from public.search_patient_labels('a1900000-0000-4000-8000-00000000000a', '%')),
  0, 'curinga digitado não casa com tudo'
);
select is(
  (select count(*)::int from public.search_patient_labels('a1900000-0000-4000-8000-00000000000a', '', 1)),
  1, 'o limite vale'
);
select throws_ok(
  $$ select * from public.search_patient_labels('b1900000-0000-4000-8000-00000000000b', '') $$,
  '42501', 'forbidden', 'rótulos de outra clínica são recusados'
);
select is(
  (select count(*)::int from public.find_patients_by_phone('a1900000-0000-4000-8000-00000000000a', '+5511961234567')),
  0, 'quem só tem agenda não usa a busca por telefone'
);

-- ===========================================================================
-- Sem permissão nenhuma
-- ===========================================================================
select pg_temp.act_as('4');
select is((select count(*)::int from public.patients), 0, 'sem patients.view não lê');
select throws_ok(
  $$ insert into public.patients (organization_id, full_name)
     values ('a1900000-0000-4000-8000-00000000000a', 'Sem permissão') $$,
  '42501', null, 'sem patients.create não grava'
);
select throws_ok(
  $$ select * from public.search_patient_labels('a1900000-0000-4000-8000-00000000000a', '') $$,
  '42501', 'forbidden', 'sem patients.view nem agenda.create não busca rótulos'
);

-- ===========================================================================
-- Administrador de B não alcança A
-- ===========================================================================
select pg_temp.act_as('3');
select is(
  (select count(*)::int from public.patients where organization_id = 'a1900000-0000-4000-8000-00000000000a'),
  0, 'B não lê paciente de A'
);
select is(
  (select count(*)::int from public.find_patients_by_phone('a1900000-0000-4000-8000-00000000000a', '+5511961234567')),
  0, 'B não acha por telefone em A'
);
select throws_ok(
  $$ select * from public.search_patient_labels('a1900000-0000-4000-8000-00000000000a', 'Ana') $$,
  '42501', 'forbidden', 'B não busca rótulos de A'
);
-- ===========================================================================
-- Autorização do responsável (com sessão): hora do servidor, só para menor, não muda
-- ===========================================================================
select pg_temp.act_as('1');
select lives_ok(
  $$ insert into public.patients (id, organization_id, full_name, birth_date, guardian_consent_at)
     values ('f1900000-0000-4000-8000-0000000000c1', 'a1900000-0000-4000-8000-00000000000a', 'Menor Um',
             (now() at time zone 'America/Sao_Paulo')::date - 3650, '2001-01-01T00:00:00Z') $$,
  'menor entra com autorização'
);
select is(
  (select guardian_consent_at from public.patients where id = 'f1900000-0000-4000-8000-0000000000c1'),
  now(), 'a hora da autorização é a do servidor, não a enviada'
);
select throws_ok(
  $$ update public.patients set guardian_consent_at = '2001-01-01T00:00:00Z'
      where id = 'f1900000-0000-4000-8000-0000000000c1' $$,
  '23514', 'guardian_consent_locked', 'autorização gravada não muda'
);
select throws_ok(
  $$ update public.patients set guardian_consent_at = null
      where id = 'f1900000-0000-4000-8000-0000000000c1' $$,
  '23514', 'guardian_consent_locked', 'autorização gravada não se apaga'
);
select lives_ok(
  $$ update public.patients set birth_date = (now() at time zone 'America/Sao_Paulo')::date - 3000
      where id = 'f1900000-0000-4000-8000-0000000000c1' $$,
  'corrigir o nascimento para outra data de menor continua possível'
);
select throws_ok(
  $$ update public.patients set birth_date = '1990-01-01' where id = 'f1900000-0000-4000-8000-0000000000c1' $$,
  '23514', 'guardian_consent_not_minor', 'com autorização, o nascimento não vira de adulto'
);
select throws_ok(
  $$ update public.patients set birth_date = null where id = 'f1900000-0000-4000-8000-0000000000c1' $$,
  '23514', 'guardian_consent_not_minor', 'com autorização, o nascimento não se apaga'
);
-- Quem era menor quando foi autorizado e hoje é adulto (gravado sem sessão, como numa importação).
reset role;
select set_config('request.jwt.claims', '', true);
insert into public.patients (id, organization_id, full_name, birth_date, guardian_consent_at) values
  ('f1900000-0000-4000-8000-0000000000c9', 'a1900000-0000-4000-8000-00000000000a', 'Cresceu',
   '2000-01-01', '2016-01-01T12:00:00Z');
set local role authenticated;
select pg_temp.act_as('1');
select lives_ok(
  $$ update public.patients set occupation = 'Adulto', birth_date = '2000-02-02'
      where id = 'f1900000-0000-4000-8000-0000000000c9' $$,
  'quem já fez 18 e tem autorização continua editável'
);
select throws_ok(
  $$ insert into public.patients (organization_id, full_name, birth_date, guardian_consent_at)
     values ('a1900000-0000-4000-8000-00000000000a', 'Adulto',
             ((now() at time zone 'America/Sao_Paulo')::date - interval '18 years')::date, now()) $$,
  '23514', 'guardian_consent_not_minor', 'quem faz 18 hoje não recebe autorização'
);
select throws_ok(
  $$ insert into public.patients (organization_id, full_name, guardian_consent_at)
     values ('a1900000-0000-4000-8000-00000000000a', 'Sem nascimento', now()) $$,
  '23514', 'guardian_consent_not_minor', 'sem data de nascimento não há autorização'
);
select throws_ok(
  $$ update public.patients set guardian_consent_at = now() where id = 'f1900000-0000-4000-8000-0000000000a1' $$,
  '23514', 'guardian_consent_not_minor', 'dar autorização depois também exige menor'
);
select lives_ok(
  $$ update public.patients
        set birth_date = ((now() at time zone 'America/Sao_Paulo')::date - interval '18 years')::date + 1,
            guardian_consent_at = '2001-01-01T00:00:00Z'
      where id = 'f1900000-0000-4000-8000-0000000000a1' $$,
  'menor por um dia recebe autorização depois'
);
select is(
  (select guardian_consent_at from public.patients where id = 'f1900000-0000-4000-8000-0000000000a1'),
  now(), 'também com a hora do servidor'
);

-- Quem cadastra e não edita: a regra do responsável vale igual.
select pg_temp.act_as('6');
select lives_ok(
  $$ insert into public.patients (organization_id, full_name, responsible_patient_id, responsible_relationship)
     values ('a1900000-0000-4000-8000-00000000000a', 'Filho Dois', 'f1900000-0000-4000-8000-0000000000d1', 'parent') $$,
  'quem só cadastra cria dependente de titular'
);
select throws_ok(
  $$ insert into public.patients (organization_id, full_name, responsible_patient_id, responsible_relationship)
     values ('a1900000-0000-4000-8000-00000000000a', 'Neto Dois', 'f1900000-0000-4000-8000-0000000000d2', 'parent') $$,
  '23514', 'responsible_is_dependent', 'quem só cadastra também não pendura dependente em dependente'
);
select is(
  (select count(*)::int from public.search_patient_labels(
     'a1900000-0000-4000-8000-00000000000a', 'Um', 20, true) where full_name = 'Filho Um'),
  0, 'busca de responsável não oferece dependente'
);
select is(
  (select count(*)::int from public.search_patient_labels(
     'a1900000-0000-4000-8000-00000000000a', 'Filho Um')),
  1, 'busca comum continua achando o dependente'
);
reset role;

-- ===========================================================================
-- Funções e registro
-- ===========================================================================
select ok(
  not has_function_privilege('anon', 'public.find_patients_by_phone(uuid,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.search_patient_labels(uuid,text,integer,boolean)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.find_patients_by_phone(uuid,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.search_patient_labels(uuid,text,integer,boolean)', 'EXECUTE'),
  'só authenticated executa as funções de paciente'
);
select ok(
  (select not prosecdef from pg_proc where oid = 'public.find_patients_by_phone(uuid,text)'::regprocedure)
  and (select prosecdef and proconfig @> array['search_path=""']
         from pg_proc where oid = 'public.search_patient_labels(uuid,text,integer,boolean)'::regprocedure),
  'telefone roda como o chamador; rótulos são definer com search_path vazio'
);
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.patients' and action = 'insert'
             and organization_id = 'a1900000-0000-4000-8000-00000000000a'
             and after ->> 'full_name' = 'Bruno Souza'),
  'o cadastro aparece em app.audit_log'
);

select * from finish();
rollback;
