-- Dados da clínica (public.clinic_profiles): uma linha por clínica, semeada por gatilho,
-- leitura por membro ativo, escrita só com clinic_settings.profile_edit, isolamento A x B,
-- restrições de formato e registro de atividades.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(35);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres, sem usuário agindo)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a1000000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-100-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo'),
  ('b1000000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-100-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');

select app.seed_default_roles('a1000000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b1000000-0000-4000-8000-00000000000b');

insert into auth.users (id, email) values
  ('10000000-0000-4000-8000-000000000001', 'ua@teste100.local'),
  ('10000000-0000-4000-8000-000000000002', 'up@teste100.local'),
  ('10000000-0000-4000-8000-000000000003', 'ub@teste100.local');

insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, v.usr, v.ctype, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a1000000-0000-4000-8000-00000000000a'::uuid, '10000000-0000-4000-8000-000000000001'::uuid, 'administrative',      'Administrador(a)'),
    ('a1000000-0000-4000-8000-00000000000a'::uuid, '10000000-0000-4000-8000-000000000002'::uuid, 'health_professional', 'Profissional'),
    ('b1000000-0000-4000-8000-00000000000b'::uuid, '10000000-0000-4000-8000-000000000003'::uuid, 'administrative',      'Administrador(a)')
  ) as v(org, usr, ctype, role_name);

-- ===========================================================================
-- Estrutura
-- ===========================================================================
select has_table('public', 'clinic_profiles', 'clinic_profiles existe');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.clinic_profiles'::regclass),
  'clinic_profiles tem RLS ligado'
);
select has_trigger('public', 'clinic_profiles', 'audit_row_change', 'clinic_profiles tem o gatilho de registro');
select has_trigger('public', 'clinic_profiles', 'zz_guard_immutable_keys', 'clinic_profiles tem a guarda de chaves');
select has_trigger('public', 'organizations', 'organizations_seed_defaults', 'organizations semeia os padrões');
select ok(
  has_table_privilege('authenticated', 'public.clinic_profiles', 'SELECT')
  and has_table_privilege('authenticated', 'public.clinic_profiles', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.clinic_profiles', 'INSERT')
  and not has_table_privilege('authenticated', 'public.clinic_profiles', 'DELETE')
  and not has_table_privilege('anon', 'public.clinic_profiles', 'SELECT')
  and not has_function_privilege('authenticated', 'app.seed_clinic_defaults(uuid)', 'EXECUTE'),
  'authenticated lê e atualiza, não insere nem apaga; anon nada; a semeadura não é do app'
);

-- ===========================================================================
-- Toda clínica tem uma linha (inclusive criada depois da migration)
-- ===========================================================================
select is_empty(
  $$ select o.id from public.organizations o
      left join public.clinic_profiles p on p.organization_id = o.id
     where p.organization_id is null $$,
  'toda clínica tem a sua linha em clinic_profiles'
);
select is(
  (select count(*)::int from public.clinic_profiles
    where organization_id in ('a1000000-0000-4000-8000-00000000000a', 'b1000000-0000-4000-8000-00000000000b')),
  2,
  'as clínicas criadas por este teste ganharam a linha pelo gatilho'
);
select is(
  (select account_type from public.clinic_profiles where organization_id = 'a1000000-0000-4000-8000-00000000000a'),
  'company',
  'a linha nasce como pessoa jurídica'
);
select lives_ok(
  $$ select app.seed_clinic_defaults('a1000000-0000-4000-8000-00000000000a') $$,
  'a semeadura é idempotente'
);
select is(
  (select count(*)::int from public.clinic_profiles where organization_id = 'a1000000-0000-4000-8000-00000000000a'),
  1,
  'repetir a semeadura não duplica a linha'
);
select throws_ok(
  $$ select app.seed_clinic_defaults('ffffffff-0000-4000-8000-0000000000ff') $$,
  '22023', 'organization_not_found', 'semear clínica inexistente é recusado'
);

-- ===========================================================================
-- Restrições de formato (como postgres)
-- ===========================================================================
select throws_ok(
  $$ update public.clinic_profiles set phone_e164 = '912345678'
      where organization_id = 'a1000000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'telefone sem + e código do país viola o formato'
);
select throws_ok(
  $$ update public.clinic_profiles set legal_rep_phone_e164 = '+0123456789'
      where organization_id = 'a1000000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'telefone do responsável começando em 0 viola o formato'
);
select throws_ok(
  $$ update public.clinic_profiles set specialties = '{xyz}'
      where organization_id = 'a1000000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'área de atuação fora da lista é recusada'
);
select throws_ok(
  $$ update public.clinic_profiles set account_type = 'outro'
      where organization_id = 'a1000000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'tipo de conta fora da lista é recusado'
);
select throws_ok(
  $$ update public.clinic_profiles set team_size = '11'
      where organization_id = 'a1000000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'tamanho de equipe fora da lista é recusado'
);
select throws_ok(
  $$ update public.clinic_profiles set trade_name = repeat('x', 121)
      where organization_id = 'a1000000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'nome fantasia acima de 120 caracteres é recusado'
);
select lives_ok(
  $$ update public.clinic_profiles
        set phone_e164 = '+351912345678', specialties = '{physiotherapy,none}', team_size = '2_5'
      where organization_id = 'a1000000-0000-4000-8000-00000000000a' $$,
  'valores válidos são aceitos'
);
select throws_ok(
  $$ update public.clinic_profiles set organization_id = 'b1000000-0000-4000-8000-00000000000b'
      where organization_id = 'a1000000-0000-4000-8000-00000000000a' $$,
  'P0L02', 'immutable_key', 'a linha não muda de clínica'
);

-- ===========================================================================
-- Administrador de A: lê e edita a de A
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  (select count(*)::int from public.clinic_profiles), 1,
  'Administrador de A lê só a linha de A'
);
update public.clinic_profiles set trade_name = 'Fantasia A'
 where organization_id = 'a1000000-0000-4000-8000-00000000000a';
select is(
  (select trade_name from public.clinic_profiles where organization_id = 'a1000000-0000-4000-8000-00000000000a'),
  'Fantasia A',
  'Administrador de A altera os dados de A'
);
select is(
  (select updated_by from public.clinic_profiles where organization_id = 'a1000000-0000-4000-8000-00000000000a'),
  '10000000-0000-4000-8000-000000000001'::uuid,
  'updated_by guarda quem alterou'
);
select throws_ok(
  $$ insert into public.clinic_profiles (organization_id) values ('b1000000-0000-4000-8000-00000000000b') $$,
  '42501', null, 'o app não insere linha de clinic_profiles'
);
select throws_ok(
  $$ delete from public.clinic_profiles where organization_id = 'a1000000-0000-4000-8000-00000000000a' $$,
  '42501', null, 'o app não apaga linha de clinic_profiles'
);
select throws_ok(
  $$ update public.clinic_profiles set organization_id = 'b1000000-0000-4000-8000-00000000000b'
      where organization_id = 'a1000000-0000-4000-8000-00000000000a' $$,
  'P0L02', 'immutable_key', 'o Administrador não move a linha para outra clínica'
);
reset role;

-- ===========================================================================
-- Profissional de A (sem profile_edit): lê, não altera
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(
  (select count(*)::int from public.clinic_profiles where organization_id = 'a1000000-0000-4000-8000-00000000000a'),
  1,
  'Profissional de A lê os dados da clínica (aparecem em documentos e mensagens)'
);
select lives_ok(
  $$ update public.clinic_profiles set trade_name = 'Invadido'
      where organization_id = 'a1000000-0000-4000-8000-00000000000a' $$,
  'o update do Profissional não dá erro, só não encontra linha'
);
reset role;
select is(
  (select trade_name from public.clinic_profiles where organization_id = 'a1000000-0000-4000-8000-00000000000a'),
  'Fantasia A',
  'Profissional (sem profile_edit) não altera os dados'
);

-- ===========================================================================
-- Isolamento: Administrador de B
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is(
  (select count(*)::int from public.clinic_profiles where organization_id = 'a1000000-0000-4000-8000-00000000000a'),
  0,
  'membro de B não lê a linha de A'
);
select is(
  (select count(*)::int from public.clinic_profiles), 1,
  'membro de B vê só a linha de B'
);
select lives_ok(
  $$ update public.clinic_profiles set trade_name = 'De B em A'
      where organization_id = 'a1000000-0000-4000-8000-00000000000a' $$,
  'o update de B sobre A não dá erro, só não encontra linha'
);
reset role;
select is(
  (select trade_name from public.clinic_profiles where organization_id = 'a1000000-0000-4000-8000-00000000000a'),
  'Fantasia A',
  'membro de B não altera a linha de A'
);

-- ===========================================================================
-- Registro de atividades
-- ===========================================================================
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.clinic_profiles' and action = 'update'
             and organization_id = 'a1000000-0000-4000-8000-00000000000a'
             and 'trade_name' = any (changed_fields)
             and after ->> 'trade_name' = 'Fantasia A'),
  'a mudança dos dados aparece em app.audit_log com antes e depois'
);
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.clinic_profiles' and action = 'insert'
             and organization_id = 'b1000000-0000-4000-8000-00000000000b'),
  'a criação da linha pelo gatilho também é registrada'
);

select * from finish();
rollback;
