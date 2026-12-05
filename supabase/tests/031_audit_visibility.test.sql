-- Quem lê o registro de atividades: só quem tem system.audit_view NAQUELA clínica.
-- Evento da plataforma (organization_id nulo) nunca aparece para usuário de clínica.
-- Tudo dentro de begin/rollback.
begin;
select plan(14);

insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a3100000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-031-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo'),
  ('b3100000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-031-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');
select app.seed_default_roles('a3100000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b3100000-0000-4000-8000-00000000000b');

-- Perfis próprios de A (sem usuário agindo, a restrita pode ser concedida):
--   Auditor: só system.audit_view. Gestor: gere perfis, sem system.audit_view.
insert into public.roles (id, organization_id, name) values
  ('31a00000-0000-4000-8000-000000000001', 'a3100000-0000-4000-8000-00000000000a', 'Auditor'),
  ('31a00000-0000-4000-8000-000000000002', 'a3100000-0000-4000-8000-00000000000a', 'Gestor');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('31a00000-0000-4000-8000-000000000001', 'a3100000-0000-4000-8000-00000000000a', 'system.audit_view'),
  ('31a00000-0000-4000-8000-000000000002', 'a3100000-0000-4000-8000-00000000000a', 'clinic_settings.roles_view'),
  ('31a00000-0000-4000-8000-000000000002', 'a3100000-0000-4000-8000-00000000000a', 'clinic_settings.roles_edit');

-- u1 Auditor de A · u2 Administrador(a) de B · u3 Profissional de A · u4 Gestor de A
-- u5 Profissional em A e Administrador(a) em B · u6 Auditor de A com vínculo inativo
insert into auth.users (id, email) values
  ('31000000-0000-4000-8000-000000000001', 'u1@teste031.local'),
  ('31000000-0000-4000-8000-000000000002', 'u2@teste031.local'),
  ('31000000-0000-4000-8000-000000000003', 'u3@teste031.local'),
  ('31000000-0000-4000-8000-000000000004', 'u4@teste031.local'),
  ('31000000-0000-4000-8000-000000000005', 'u5@teste031.local'),
  ('31000000-0000-4000-8000-000000000006', 'u6@teste031.local');

update public.organizations set max_users = 50; -- limite do plano (1.6): este teste usa mais pessoas que o padrão
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, v.usr,
       case when v.role_name = 'Profissional' then 'health_professional' else 'administrative' end, v.status,
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3100000-0000-4000-8000-00000000000a'::uuid, '31000000-0000-4000-8000-000000000001'::uuid, 'active',   'Auditor'),
    ('b3100000-0000-4000-8000-00000000000b'::uuid, '31000000-0000-4000-8000-000000000002'::uuid, 'active',   'Administrador(a)'),
    ('a3100000-0000-4000-8000-00000000000a'::uuid, '31000000-0000-4000-8000-000000000003'::uuid, 'active',   'Profissional'),
    ('a3100000-0000-4000-8000-00000000000a'::uuid, '31000000-0000-4000-8000-000000000004'::uuid, 'active',   'Gestor'),
    ('a3100000-0000-4000-8000-00000000000a'::uuid, '31000000-0000-4000-8000-000000000005'::uuid, 'active',   'Profissional'),
    ('b3100000-0000-4000-8000-00000000000b'::uuid, '31000000-0000-4000-8000-000000000005'::uuid, 'active',   'Administrador(a)'),
    ('a3100000-0000-4000-8000-00000000000a'::uuid, '31000000-0000-4000-8000-000000000006'::uuid, 'inactive', 'Auditor')
  ) as v(org, usr, status, role_name);

-- Evento da plataforma (sem clínica).
select app.log_event(null, 'login', 'platform', 'p-031', null, '{}', null);

select ok(
  exists (select 1 from app.audit_log where organization_id = 'a3100000-0000-4000-8000-00000000000a')
  and exists (select 1 from app.audit_log where organization_id = 'b3100000-0000-4000-8000-00000000000b')
  and exists (select 1 from app.audit_log where organization_id is null and entity_id = 'p-031'),
  'há linhas de A, de B e da plataforma no registro (pré-condição)'
);

-- ===== Auditor de A: vê A, só A =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"31000000-0000-4000-8000-000000000001","role":"authenticated"}';
select ok(
  exists (select 1 from app.audit_log where organization_id = 'a3100000-0000-4000-8000-00000000000a'),
  'Auditor de A vê as linhas de A'
);
select is_empty(
  $$ select 1 from app.audit_log where organization_id is distinct from 'a3100000-0000-4000-8000-00000000000a' $$,
  'Auditor de A não vê nenhuma linha que não seja de A (nem de B, nem da plataforma)'
);
reset role;
set local request.jwt.claims = '';

-- ===== Administrador(a) de B: vê B, nada de A =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"31000000-0000-4000-8000-000000000002","role":"authenticated"}';
select ok(
  exists (select 1 from app.audit_log where organization_id = 'b3100000-0000-4000-8000-00000000000b'),
  'Administrador(a) de B vê as linhas de B'
);
select is_empty(
  $$ select 1 from app.audit_log where organization_id = 'a3100000-0000-4000-8000-00000000000a' $$,
  'Administrador(a) de B não vê nenhuma linha de A'
);
select is_empty(
  $$ select 1 from app.audit_log where organization_id is null $$,
  'Administrador(a) de B não vê eventos da plataforma'
);
reset role;
set local request.jwt.claims = '';

-- ===== Sem a permissão: nada =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"31000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is_empty($$ select 1 from app.audit_log $$, 'Profissional de A (sem system.audit_view) não vê nada');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"31000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is_empty($$ select 1 from app.audit_log $$, 'Gestor de A (sem system.audit_view) não vê nada');
-- Restrita: quem não tem system.audit_view não a concede, nem ao próprio perfil.
select throws_ok(
  $$ insert into public.role_permissions (role_id, organization_id, permission_key)
     values ('31a00000-0000-4000-8000-000000000002', 'a3100000-0000-4000-8000-00000000000a', 'system.audit_view') $$,
  'P0L06', 'restricted_permission',
  'Gestor sem system.audit_view não a concede ao próprio perfil'
);
select is_empty($$ select 1 from app.audit_log $$, 'e continua sem ver o registro');
reset role;
set local request.jwt.claims = '';

-- ===== Vínculo inativo: nada =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"31000000-0000-4000-8000-000000000006","role":"authenticated"}';
select is_empty($$ select 1 from app.audit_log $$, 'Auditor com vínculo inativo não vê nada');
reset role;
set local request.jwt.claims = '';

-- ===== Profissional em A e Administrador(a) em B: só B =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"31000000-0000-4000-8000-000000000005","role":"authenticated"}';
select ok(
  exists (select 1 from app.audit_log where organization_id = 'b3100000-0000-4000-8000-00000000000b'),
  'multi vê as linhas de B (onde é Administrador(a))'
);
select is_empty(
  $$ select 1 from app.audit_log where organization_id = 'a3100000-0000-4000-8000-00000000000a' $$,
  'multi não vê as linhas de A (onde é Profissional)'
);
reset role;
set local request.jwt.claims = '';

-- ===== anon: nada =====
set local role anon;
select throws_ok($$ select 1 from app.audit_log $$, '42501', null, 'anon não lê o registro');
reset role;

select * from finish();
rollback;
