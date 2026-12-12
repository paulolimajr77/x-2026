-- 1.38: create_intake_link ganhou o 4º argumento (canal: whatsapp, copy ou email); as chamadas daqui passam 'copy'.
-- O que o canal grava e recusa é provado no 402.
-- Solicitar dados por link (tarefa 1.12): public.patient_intake_links, public.create_intake_link,
-- public.intake_link_lookup, public.intake_link_submit e public.intake_rate_note.
-- Cobre: quem cria (patients.edit e o alcance "só os meus"), um link aberto por paciente, funções
-- do link só para service_role, validade, uso único, revogação, paciente arquivado e clínica
-- suspensa, lista branca de campos, registro de atividades (origem 'api') e isolamento A x B.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(55);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a2900000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-290-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30),
  ('b2900000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-290-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-290-%';

insert into auth.users (id, email)
select ('29000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste290.local'
  from unnest(array['01','02','03','04','07']) as n;

insert into public.roles (id, organization_id, name) values
  ('c2900000-0000-4000-8000-000000000001', 'a2900000-0000-4000-8000-00000000000a', 'Só vê'),
  ('c2900000-0000-4000-8000-000000000002', 'a2900000-0000-4000-8000-00000000000a', 'Só os meus');

insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c2900000-0000-4000-8000-000000000001', 'a2900000-0000-4000-8000-00000000000a',
   'patients.view', 'team', null),
  ('c2900000-0000-4000-8000-000000000002', 'a2900000-0000-4000-8000-00000000000a',
   'patients.view', 'own', null),
  ('c2900000-0000-4000-8000-000000000002', 'a2900000-0000-4000-8000-00000000000a',
   'patients.edit', null, null);

-- 01 admin A · 02 "Só vê" · 03 "Só os meus" · 07 admin de B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('29000000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a2900000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'Administrador(a)'),
    ('a2900000-0000-4000-8000-00000000000a'::uuid, '02', 'administrative', 'Só vê'),
    ('a2900000-0000-4000-8000-00000000000a'::uuid, '03', 'health_professional', 'Só os meus'),
    ('b2900000-0000-4000-8000-00000000000b'::uuid, '07', 'health_professional', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '29000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.anonymous() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a2900000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b2900000-0000-4000-8000-00000000000b'::uuid
$$;
create function pg_temp.pid(p text) returns uuid language sql immutable as $$
  select ('f2900000-0000-4000-8000-0000000000' || p)::uuid
$$;
create function pg_temp.h(p text) returns text language sql immutable as $$
  select repeat(p, 64)
$$;
grant execute on function pg_temp.act_as(text), pg_temp.anonymous(), pg_temp.a(), pg_temp.b(),
  pg_temp.pid(text), pg_temp.h(text) to authenticated, service_role;
-- 1.47: o envio pelo link agora leva o aceite de privacidade como 3º argumento.
create function pg_temp.consent() returns jsonb language sql immutable as $$
  select jsonb_build_object('text_version', '2026-12-v1', 'text_shown', 'Autorizo o tratamento dos meus dados.',
    'locale', 'pt-PT', 'ip', '203.0.113.9', 'user_agent', 'Mozilla/5.0 teste')
$$;
grant execute on function pg_temp.consent() to authenticated, service_role;

-- 11 Ana (A, completa) · 12 Beto (A) · 13 criado pelo "só os meus" · 14 arquivado ·
-- 15 menor com autorização do responsável · 21 paciente de B.
insert into public.patients (id, organization_id, full_name, phone_e164, city, created_by) values
  (pg_temp.pid('11'), pg_temp.a(), 'Ana Link', '+351910000011', 'Porto', null),
  (pg_temp.pid('12'), pg_temp.a(), 'Beto Link', '+351910000012', null, null),
  (pg_temp.pid('13'), pg_temp.a(), 'Meu Paciente', '+351910000013', null,
   '29000000-0000-4000-8000-000000000003'),
  (pg_temp.pid('14'), pg_temp.a(), 'Arquivado', '+351910000014', null, null),
  (pg_temp.pid('21'), pg_temp.b(), 'Paciente B', '+5511990000021', null, null);
insert into public.patients (id, organization_id, full_name, birth_date, guardian_consent_at) values
  (pg_temp.pid('15'), pg_temp.a(), 'Menor', date '2020-01-01', now());
update public.patients set archived_at = now() where id = pg_temp.pid('14');

-- ---------------------------------------------------------------------------
-- Esquema e privilégios
-- ---------------------------------------------------------------------------
select has_table('public', 'patient_intake_links', 'tabela dos links existe');
select hasnt_column('public', 'patient_intake_links', 'token', 'o token em claro não é guardado');
select ok(
  not has_table_privilege('authenticated', 'public.patient_intake_links', 'INSERT, UPDATE, DELETE')
  and not has_table_privilege('anon', 'public.patient_intake_links', 'SELECT, INSERT, UPDATE, DELETE'),
  'o app não grava direto na tabela (só pela função) e anon não vê nada'
);
select ok(
  not has_function_privilege('authenticated', 'public.intake_link_lookup(text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.intake_link_lookup(text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.intake_link_submit(text, jsonb, jsonb)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.intake_link_submit(text, jsonb, jsonb)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.intake_rate_note(text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.intake_rate_note(text)', 'EXECUTE'),
  'authenticated e anon não executam as funções do link'
);
select ok(
  has_function_privilege('service_role', 'public.intake_link_lookup(text)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.intake_link_submit(text, jsonb, jsonb)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.intake_rate_note(text)', 'EXECUTE'),
  'service_role executa as funções do link'
);

-- ---------------------------------------------------------------------------
-- Criar o link
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('01');
select lives_ok(
  $$ select public.create_intake_link(pg_temp.a(), pg_temp.pid('11'), pg_temp.h('1'), 'copy') $$,
  'quem tem patients.edit cria o link'
);
select lives_ok(
  $$ select public.create_intake_link(pg_temp.a(), pg_temp.pid('11'), pg_temp.h('2'), 'copy') $$,
  'criar de novo para o mesmo paciente é aceito'
);
select is(
  (select count(*)::int from public.patient_intake_links
    where patient_id = pg_temp.pid('11') and revoked_at is null and used_at is null),
  1,
  'só um link aberto por paciente: o anterior foi revogado'
);
select ok(
  (select expires_at > now() + interval '6 days 23 hours' and expires_at <= now() + interval '7 days'
     from public.patient_intake_links where token_sha256 = pg_temp.h('2')),
  'o link vale 7 dias'
);
select throws_ok(
  $$ select public.create_intake_link(pg_temp.a(), pg_temp.pid('14'), pg_temp.h('3'), 'copy') $$,
  'P0002', 'patient_not_found', 'paciente arquivado não ganha link'
);
select throws_ok(
  $$ select public.create_intake_link(pg_temp.a(), pg_temp.pid('21'), pg_temp.h('3'), 'copy') $$,
  'P0002', 'patient_not_found', 'paciente de outra clínica não ganha link nesta'
);
select throws_ok(
  $$ select public.create_intake_link(pg_temp.b(), pg_temp.pid('21'), pg_temp.h('3'), 'copy') $$,
  '42501', 'forbidden', 'não se cria link em clínica alheia'
);
select throws_ok(
  $$ select public.create_intake_link(pg_temp.a(), pg_temp.pid('11'), 'curto', 'copy') $$,
  '22023', 'invalid_request', 'o hash tem de ser um sha256 em hexadecimal'
);
select pg_temp.act_as('02');
select throws_ok(
  $$ select public.create_intake_link(pg_temp.a(), pg_temp.pid('11'), pg_temp.h('3'), 'copy') $$,
  '42501', 'forbidden', 'quem só vê pacientes não cria link'
);
select is(
  (select count(*)::int from public.patient_intake_links), 0,
  'quem só vê pacientes não lê os links'
);
select pg_temp.act_as('03');
select throws_ok(
  $$ select public.create_intake_link(pg_temp.a(), pg_temp.pid('12'), pg_temp.h('3'), 'copy') $$,
  'P0002', 'patient_not_found', '"só os meus" não cria link para paciente que não vê'
);
select lives_ok(
  $$ select public.create_intake_link(pg_temp.a(), pg_temp.pid('13'), pg_temp.h('4'), 'copy') $$,
  '"só os meus" cria link para o próprio paciente'
);
select is(
  (select count(*)::int from public.patient_intake_links), 1,
  '"só os meus" lê só o link do próprio paciente'
);
select pg_temp.act_as('07');
select is(
  (select count(*)::int from public.patient_intake_links), 0,
  'isolamento: a clínica B não vê os links da A'
);
select lives_ok(
  $$ select public.create_intake_link(pg_temp.b(), pg_temp.pid('21'), pg_temp.h('b'), 'copy') $$,
  'a clínica B cria o link do paciente dela'
);
select throws_ok(
  $$ select public.intake_link_lookup(pg_temp.h('2')) $$,
  '42501', null, 'sessão de usuário não consulta o link'
);
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('2'), '{}'::jsonb, pg_temp.consent()) $$,
  '42501', null, 'sessão de usuário não envia pelo link'
);
reset role;

-- ---------------------------------------------------------------------------
-- Consultar e enviar (como o servidor do app, sem usuário)
-- ---------------------------------------------------------------------------
select pg_temp.anonymous();
set local role service_role;
select is(
  (select count(*)::int from public.intake_link_lookup(pg_temp.h('9'))), 0,
  'hash desconhecido devolve vazio'
);
select results_eq(
  $$ select state, clinic_name, country, locale from public.intake_link_lookup(pg_temp.h('2')) $$,
  $$ values ('open'::text, 'Clínica A'::text, 'PT'::text, 'pt-PT'::text) $$,
  'link aberto devolve só a clínica, o país e o idioma'
);
select is(
  (select state from public.intake_link_lookup(pg_temp.h('1'))), 'link_revoked',
  'o link substituído aparece revogado'
);
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('1'), '{"city":"Lisboa"}', pg_temp.consent()) $$,
  'P0001', 'link_revoked', 'link revogado não envia'
);
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('9'), '{"city":"Lisboa"}', pg_temp.consent()) $$,
  'P0001', 'link_invalid', 'hash desconhecido não envia'
);
select lives_ok(
  $$ select public.intake_link_submit(pg_temp.h('2'), jsonb_build_object(
       'birth_date', '1990-05-04', 'tax_id', '123456789', 'email', 'ana@exemplo.test',
       'city', '', 'street', 'Rua Um', 'emergency_name', 'Rui',
       'emergency_phone_e164', '+351910000099',
       'full_name', 'Outro Nome', 'phone_e164', '+351999999999', 'status', 'inactive',
       'insurance_number', '999', 'archived_at', '2020-01-01', 'organization_id', pg_temp.b()), pg_temp.consent()) $$,
  'link aberto envia'
);
reset role;
select results_eq(
  $$ select birth_date, tax_id, email, street, city, emergency_name, emergency_phone_e164
       from public.patients where id = pg_temp.pid('11') $$,
  $$ values (date '1990-05-04', '123456789'::text, 'ana@exemplo.test'::text, 'Rua Um'::text,
             'Porto'::text, 'Rui'::text, '+351910000099'::text) $$,
  'grava os campos da lista branca; campo vazio não apaga o que havia'
);
select results_eq(
  $$ select full_name, phone_e164, status, insurance_number, archived_at, organization_id
       from public.patients where id = pg_temp.pid('11') $$,
  $$ values ('Ana Link'::text, '+351910000011'::text, 'active'::text, null::text,
             null::timestamptz, pg_temp.a()) $$,
  'nome, telefone, situação, seguro e clínica não mudam pelo link'
);
select ok(
  (select used_at is not null from public.patient_intake_links where token_sha256 = pg_temp.h('2')),
  'o link fica marcado como usado'
);
select results_eq(
  $$ select l.origin, l.actor_user_id, l.metadata ->> 'via', l.organization_id
       from app.audit_log l
      where l.entity = 'public.patients' and l.entity_id = pg_temp.pid('11')::text
        and l.action = 'update' $$,
  $$ values ('api'::text, null::uuid, 'intake_link'::text, pg_temp.a()) $$,
  'o registro diz: origem api, via intake_link, sem usuário'
);
select is(
  (select count(*)::int from app.audit_log l
    where l.entity = 'public.patient_intake_links'
      and (l.before ->> 'token_sha256' ~ '^[0-9a-f]{64}$' or l.after ->> 'token_sha256' ~ '^[0-9a-f]{64}$')),
  0,
  'o hash do link não vai para o registro'
);
set local role service_role;
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('2'), '{"city":"Lisboa"}', pg_temp.consent()) $$,
  'P0001', 'link_used', 'enviar duas vezes é recusado'
);
select is(
  (select state from public.intake_link_lookup(pg_temp.h('2'))), 'link_used',
  'o link usado aparece como usado'
);
reset role;

-- Vencido
insert into public.patient_intake_links
  (organization_id, patient_id, token_sha256, expires_at, created_by)
values (pg_temp.a(), pg_temp.pid('12'), pg_temp.h('5'), now() - interval '1 minute',
        '29000000-0000-4000-8000-000000000001');
set local role service_role;
select is(
  (select state from public.intake_link_lookup(pg_temp.h('5'))), 'link_expired',
  'link vencido aparece vencido'
);
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('5'), '{"city":"Lisboa"}', pg_temp.consent()) $$,
  'P0001', 'link_expired', 'link vencido não envia'
);

-- Dados que o banco recusa não gastam o link
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('4'), '{"birth_date":"ontem"}', pg_temp.consent()) $$,
  'P0001', 'invalid_data', 'data que não é data é recusada'
);
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('4'), jsonb_build_object('city', repeat('x', 9000)), pg_temp.consent()) $$,
  'P0001', 'invalid_data', 'envio grande demais é recusado'
);
select is(
  (select state from public.intake_link_lookup(pg_temp.h('4'))), 'open',
  'envio recusado não gasta o link'
);
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('4'), '{"city":"Lisboa"}', null) $$,
  'P0001', 'consent_required', 'sem o aceite de privacidade o envio é recusado'
);
select is(
  (select state from public.intake_link_lookup(pg_temp.h('4'))), 'open',
  'e a recusa por falta de aceite não gasta o link'
);
reset role;

-- Paciente arquivado e clínica suspensa derrubam o link
update public.patients set archived_at = now() where id = pg_temp.pid('13');
set local role service_role;
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('4'), '{"city":"Lisboa"}', pg_temp.consent()) $$,
  'P0001', 'link_revoked', 'paciente arquivado: o link deixa de valer'
);
select is(
  (select state from public.intake_link_lookup(pg_temp.h('4'))), 'link_revoked',
  'e a página já mostra o link como sem validade'
);
reset role;
update public.organizations set status = 'suspended' where id = pg_temp.b();
set local role service_role;
select is(
  (select state from public.intake_link_lookup(pg_temp.h('b'))), 'link_revoked',
  'clínica suspensa: o link deixa de valer'
);
reset role;

-- Autorização do responsável: pelo link o nascimento não vira o de um adulto
set local role authenticated;
select pg_temp.act_as('01');
select public.create_intake_link(pg_temp.a(), pg_temp.pid('15'), pg_temp.h('6'), 'copy');
reset role;
select pg_temp.anonymous();
set local role service_role;
select throws_ok(
  $$ select public.intake_link_submit(pg_temp.h('6'), '{"birth_date":"1980-01-01"}', pg_temp.consent()) $$,
  'P0001', 'invalid_data', 'menor autorizado não vira adulto pelo link'
);

-- Faturação de empresa: o link não põe telefone nem nascimento, mesmo sem dizer o tipo
reset role;
update public.patients set billing_kind = 'company' where id = pg_temp.pid('12');
set local role authenticated;
select pg_temp.act_as('01');
select public.create_intake_link(pg_temp.a(), pg_temp.pid('12'), pg_temp.h('8'), 'copy');
reset role;
select pg_temp.anonymous();
set local role service_role;
select lives_ok(
  $$ select public.intake_link_submit(pg_temp.h('8'), jsonb_build_object(
       'billing_name', 'Empresa Lda', 'billing_phone_e164', '+351910000055',
       'billing_birth_date', '1990-01-01'), pg_temp.consent()) $$,
  'envio sem tipo de pagador numa ficha de empresa passa'
);
reset role;
select results_eq(
  $$ select billing_kind, billing_name, billing_phone_e164, billing_birth_date
       from public.patients where id = pg_temp.pid('12') $$,
  $$ values ('company'::text, 'Empresa Lda'::text, null::text, null::date) $$,
  'continua empresa, sem telefone nem nascimento de faturação'
);
select pg_temp.anonymous();
set local role service_role;

-- ---------------------------------------------------------------------------
-- Limite de envios por IP: 10 por hora
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int from generate_series(1, 10) g where public.intake_rate_note(pg_temp.h('c'))),
  10, '10 envios por hora do mesmo IP passam'
);
select is(public.intake_rate_note(pg_temp.h('c')), false, 'o 11º é recusado');
select is(public.intake_rate_note(pg_temp.h('d')), true, 'outro IP tem a conta própria');
select throws_ok(
  $$ select public.intake_rate_note('1.2.3.4') $$,
  '22023', 'invalid_request', 'o IP só entra como sha256'
);
reset role;
update app.intake_submit_attempts set attempted_at = now() - interval '61 minutes'
 where ip_sha256 = pg_temp.h('c');
set local role service_role;
select is(public.intake_rate_note(pg_temp.h('c')), true, 'passada a hora, volta a aceitar');
reset role;

-- ---------------------------------------------------------------------------
-- Chaves imutáveis e ligação entre clínicas
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ update public.patient_intake_links set patient_id = pg_temp.pid('12')
      where token_sha256 = pg_temp.h('6') $$,
  null, null, 'o paciente do link não muda'
);
select throws_ok(
  $$ insert into public.patient_intake_links (organization_id, patient_id, token_sha256, expires_at)
     values (pg_temp.a(), pg_temp.pid('21'), pg_temp.h('7'), now() + interval '1 day') $$,
  '23503', null, 'link não aponta para paciente de outra clínica'
);

select * from finish();
rollback;
