-- Aparência da clínica (public.clinic_appearance): uma linha por clínica, semeada junto com os
-- outros padrões; leitura por membro ativo; escrita só com clinic_settings.profile_edit;
-- isolamento A x B; só valores conhecidos (vão para a página) e registro de atividades.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(37);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres, sem usuário agindo)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a1560000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-156-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo'),
  ('b1560000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-156-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');

select app.seed_default_roles('a1560000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b1560000-0000-4000-8000-00000000000b');

insert into auth.users (id, email) values
  ('15600000-0000-4000-8000-000000000001', 'ua@teste156.local'),
  ('15600000-0000-4000-8000-000000000002', 'up@teste156.local'),
  ('15600000-0000-4000-8000-000000000003', 'ub@teste156.local'),
  ('15600000-0000-4000-8000-000000000004', 'ui@teste156.local');

insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, v.usr, v.ctype, v.status,
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a1560000-0000-4000-8000-00000000000a'::uuid, '15600000-0000-4000-8000-000000000001'::uuid, 'administrative',      'active',   'Administrador(a)'),
    ('a1560000-0000-4000-8000-00000000000a'::uuid, '15600000-0000-4000-8000-000000000002'::uuid, 'health_professional', 'active',   'Profissional'),
    ('b1560000-0000-4000-8000-00000000000b'::uuid, '15600000-0000-4000-8000-000000000003'::uuid, 'administrative',      'active',   'Administrador(a)'),
    ('a1560000-0000-4000-8000-00000000000a'::uuid, '15600000-0000-4000-8000-000000000004'::uuid, 'health_professional', 'inactive', 'Profissional')
  ) as v(org, usr, ctype, status, role_name);

-- ===========================================================================
-- Estrutura
-- ===========================================================================
select has_table('public', 'clinic_appearance', 'clinic_appearance existe');
select col_is_pk('public', 'clinic_appearance', 'organization_id', 'a clínica é a chave');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.clinic_appearance'::regclass),
  'clinic_appearance tem RLS ligado'
);
select has_trigger('public', 'clinic_appearance', 'audit_row_change', 'tem o gatilho de registro');
select has_trigger('public', 'clinic_appearance', 'zz_guard_immutable_keys', 'tem a guarda de chaves');
select ok(
  has_table_privilege('authenticated', 'public.clinic_appearance', 'SELECT')
  and has_table_privilege('authenticated', 'public.clinic_appearance', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.clinic_appearance', 'INSERT')
  and not has_table_privilege('authenticated', 'public.clinic_appearance', 'DELETE')
  and not has_table_privilege('anon', 'public.clinic_appearance', 'SELECT'),
  'authenticated lê e atualiza, não insere nem apaga; anon nada'
);

-- ===========================================================================
-- Toda clínica nasce com a linha, sem perder os outros padrões
-- ===========================================================================
select is_empty(
  $$ select o.id from public.organizations o
      left join public.clinic_appearance a on a.organization_id = o.id
     where a.organization_id is null $$,
  'toda clínica tem a sua linha em clinic_appearance'
);
select results_eq(
  $$ select theme, accent, font_size, border_width, radius from public.clinic_appearance
      where organization_id = 'a1560000-0000-4000-8000-00000000000a' $$,
  $$ values ('light'::text, '#0A6E78'::text, 'default'::text, 'thin'::text, 'soft'::text) $$,
  'clínica nova nasce com o padrão do desenho'
);
select ok(
  exists (select 1 from public.clinic_profiles where organization_id = 'a1560000-0000-4000-8000-00000000000a')
  and exists (select 1 from public.org_settings where organization_id = 'a1560000-0000-4000-8000-00000000000a')
  and (select count(*) from public.business_hours where organization_id = 'a1560000-0000-4000-8000-00000000000a') = 7,
  'os padrões anteriores (dados, marcos e horários) continuam semeados'
);
select lives_ok(
  $$ select app.seed_clinic_defaults('a1560000-0000-4000-8000-00000000000a') $$,
  'a semeadura é idempotente'
);
select ok(
  not has_function_privilege('authenticated', 'app.seed_clinic_defaults(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'app.seed_clinic_defaults(uuid)', 'EXECUTE')
  and not has_function_privilege('service_role', 'app.seed_clinic_defaults(uuid)', 'EXECUTE'),
  'a semeadura continua fora do alcance do app'
);

-- ===========================================================================
-- Só valores conhecidos (como postgres)
-- ===========================================================================
select throws_ok(
  $$ update public.clinic_appearance set accent = 'red'
      where organization_id = 'a1560000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'nome de cor é recusado'
);
select throws_ok(
  $$ update public.clinic_appearance set accent = '#12'
      where organization_id = 'a1560000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'cor incompleta é recusada'
);
select throws_ok(
  $$ update public.clinic_appearance set accent = '#0A6E78;}body{display:none'
      where organization_id = 'a1560000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'texto depois da cor é recusado'
);
select throws_ok(
  $$ update public.clinic_appearance set accent = E'#0A6E78\n'
      where organization_id = 'a1560000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'quebra de linha depois da cor é recusada'
);
select throws_ok(
  $$ update public.clinic_appearance set theme = 'blue'
      where organization_id = 'a1560000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'tema fora da lista é recusado'
);
select throws_ok(
  $$ update public.clinic_appearance set font_size = '20px'
      where organization_id = 'a1560000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'tamanho da letra fora da lista é recusado'
);
select throws_ok(
  $$ update public.clinic_appearance set border_width = '9px'
      where organization_id = 'a1560000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'espessura fora da lista é recusada'
);
select throws_ok(
  $$ update public.clinic_appearance set radius = 'wavy'
      where organization_id = 'a1560000-0000-4000-8000-00000000000a' $$,
  '23514', null, 'cantos fora da lista são recusados'
);
select throws_ok(
  $$ update public.clinic_appearance set theme = null
      where organization_id = 'a1560000-0000-4000-8000-00000000000a' $$,
  '23502', null, 'o tema é obrigatório'
);
select throws_ok(
  $$ update public.clinic_appearance set organization_id = 'b1560000-0000-4000-8000-00000000000b'
      where organization_id = 'a1560000-0000-4000-8000-00000000000a' $$,
  'P0L02', 'immutable_key', 'a linha não muda de clínica'
);

-- ===========================================================================
-- Administrador de A: lê e grava a de A, não insere nem apaga
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"15600000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  (select count(*)::int from public.clinic_appearance), 1,
  'Administrador de A lê só a linha de A'
);
update public.clinic_appearance
   set theme = 'dark', accent = '#ffff00', font_size = 'large', border_width = 'strong', radius = 'round'
 where organization_id = 'a1560000-0000-4000-8000-00000000000a';
select results_eq(
  $$ select theme, accent, font_size, border_width, radius, updated_by from public.clinic_appearance
      where organization_id = 'a1560000-0000-4000-8000-00000000000a' $$,
  $$ values ('dark'::text, '#ffff00'::text, 'large'::text, 'strong'::text, 'round'::text,
             '15600000-0000-4000-8000-000000000001'::uuid) $$,
  'Administrador de A grava as escolhas, e fica quem alterou'
);
select throws_ok(
  $$ insert into public.clinic_appearance (organization_id) values ('b1560000-0000-4000-8000-00000000000b') $$,
  '42501', null, 'o app não insere linha'
);
select throws_ok(
  $$ delete from public.clinic_appearance where organization_id = 'a1560000-0000-4000-8000-00000000000a' $$,
  '42501', null, 'o app não apaga linha'
);
select is_empty(
  $$ update public.clinic_appearance set theme = 'dark'
      where organization_id = 'b1560000-0000-4000-8000-00000000000b' returning 1 $$,
  'Administrador de A não grava na clínica B'
);
reset role;
select is(
  (select theme from public.clinic_appearance where organization_id = 'b1560000-0000-4000-8000-00000000000b'),
  'light', 'a clínica B continua no padrão'
);

-- ===========================================================================
-- Profissional de A (sem profile_edit): recebe a aparência, não grava
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"15600000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(
  (select theme from public.clinic_appearance where organization_id = 'a1560000-0000-4000-8000-00000000000a'),
  'dark', 'todo membro ativo lê a aparência da sua clínica'
);
select is_empty(
  $$ update public.clinic_appearance set theme = 'light'
      where organization_id = 'a1560000-0000-4000-8000-00000000000a' returning 1 $$,
  'sem a permissão o update não encontra linha'
);
reset role;
select is(
  (select theme from public.clinic_appearance where organization_id = 'a1560000-0000-4000-8000-00000000000a'),
  'dark', 'membro sem a permissão não grava'
);

-- ===========================================================================
-- Vínculo inativo: nem lê
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"15600000-0000-4000-8000-000000000004","role":"authenticated"}';
select is_empty(
  $$ select 1 from public.clinic_appearance $$,
  'vínculo inativo não lê a aparência'
);
reset role;

-- ===========================================================================
-- Isolamento: Administrador de B
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"15600000-0000-4000-8000-000000000003","role":"authenticated"}';
select is_empty(
  $$ select 1 from public.clinic_appearance
      where organization_id = 'a1560000-0000-4000-8000-00000000000a' $$,
  'membro de B não lê a linha de A'
);
select results_eq(
  $$ select organization_id from public.clinic_appearance $$,
  $$ values ('b1560000-0000-4000-8000-00000000000b'::uuid) $$,
  'membro de B vê só a linha de B'
);
select is_empty(
  $$ update public.clinic_appearance set accent = '#000000'
      where organization_id = 'a1560000-0000-4000-8000-00000000000a' returning 1 $$,
  'o update de B sobre A não encontra linha'
);
reset role;
select is(
  (select accent from public.clinic_appearance where organization_id = 'a1560000-0000-4000-8000-00000000000a'),
  '#ffff00', 'membro de B não altera a linha de A'
);

-- ===========================================================================
-- Registro de atividades
-- ===========================================================================
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.clinic_appearance' and action = 'update'
             and organization_id = 'a1560000-0000-4000-8000-00000000000a'
             and 'accent' = any (changed_fields)
             and after ->> 'accent' = '#ffff00'),
  'a mudança da aparência aparece em app.audit_log com antes e depois'
);
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.clinic_appearance' and action = 'insert'
             and organization_id = 'b1560000-0000-4000-8000-00000000000b'),
  'a criação da linha pelo gatilho também é registrada'
);

select * from finish();
rollback;
