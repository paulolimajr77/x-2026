-- Módulos comerciais por clínica (public.org_modules, app.has_module).
-- Leitura: membros ATIVOS da clínica. Escrita: só a plataforma (postgres/service_role;
-- as funções da plataforma vêm na tarefa 0.10). Tudo dentro de begin/rollback.
begin;
select plan(38);

insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a4000000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-040-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo'),
  ('b4000000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-040-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');
select app.seed_default_roles('a4000000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b4000000-0000-4000-8000-00000000000b');

-- u1 membro de A · u2 membro de B · u3 membro de A e de B · u4 convidado em A · u5 inativo em A
-- u6 sem vínculo nenhum
insert into auth.users (id, email) values
  ('40000000-0000-4000-8000-000000000001', 'u1@teste040.local'),
  ('40000000-0000-4000-8000-000000000002', 'u2@teste040.local'),
  ('40000000-0000-4000-8000-000000000003', 'u3@teste040.local'),
  ('40000000-0000-4000-8000-000000000004', 'u4@teste040.local'),
  ('40000000-0000-4000-8000-000000000005', 'u5@teste040.local'),
  ('40000000-0000-4000-8000-000000000006', 'u6@teste040.local');

update public.organizations set max_users = 50; -- limite do plano (1.6): este teste usa mais pessoas que o padrão
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, v.usr, 'administrative', v.status,
       (select r.id from public.roles r where r.organization_id = v.org and r.name = 'Administrador(a)')
  from (values
    ('a4000000-0000-4000-8000-00000000000a'::uuid, '40000000-0000-4000-8000-000000000001'::uuid, 'active'),
    ('b4000000-0000-4000-8000-00000000000b'::uuid, '40000000-0000-4000-8000-000000000002'::uuid, 'active'),
    ('a4000000-0000-4000-8000-00000000000a'::uuid, '40000000-0000-4000-8000-000000000003'::uuid, 'active'),
    ('b4000000-0000-4000-8000-00000000000b'::uuid, '40000000-0000-4000-8000-000000000003'::uuid, 'active'),
    ('a4000000-0000-4000-8000-00000000000a'::uuid, '40000000-0000-4000-8000-000000000004'::uuid, 'invited'),
    ('a4000000-0000-4000-8000-00000000000a'::uuid, '40000000-0000-4000-8000-000000000005'::uuid, 'inactive')
  ) as v(org, usr, status);

-- ===== estrutura =====
select has_table('public', 'org_modules', 'org_modules existe');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.org_modules'::regclass),
  'org_modules tem RLS ligado'
);
select ok(
  not has_table_privilege('anon', 'public.org_modules', 'SELECT')
  and has_table_privilege('authenticated', 'public.org_modules', 'SELECT')
  and not has_table_privilege('authenticated', 'public.org_modules', 'INSERT')
  and not has_table_privilege('authenticated', 'public.org_modules', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.org_modules', 'DELETE'),
  'authenticated só lê org_modules; anon nada'
);
select ok(
  not has_function_privilege('anon', 'app.has_module(uuid, text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.has_module(uuid, text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'app.has_module(uuid, text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.has_module(uuid, text)', 'EXECUTE'),
  'anon não executa has_module; authenticated executa'
);

-- ===== postgres (plataforma): checks e travas =====
select throws_ok(
  $$ insert into public.org_modules (organization_id, module_key, enabled)
     values ('a4000000-0000-4000-8000-00000000000a', 'inexistente', true) $$,
  '23514', null, 'chave de módulo fora das 7 é recusada'
);
select throws_ok(
  $$ insert into public.org_modules (organization_id, module_key, enabled, ai_allowance_cents)
     values ('a4000000-0000-4000-8000-00000000000a', 'ai_agent', true, -1) $$,
  '23514', null, 'franquia de IA negativa é recusada'
);
select throws_ok(
  $$ insert into public.org_modules (organization_id, module_key, enabled)
     values ('c4000000-0000-4000-8000-00000000000c', 'ai_agent', true) $$,
  '23503', null, 'módulo de clínica inexistente é recusado'
);

-- ===== sem linha nenhuma =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"40000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(app.has_module('a4000000-0000-4000-8000-00000000000a', 'base'), true,
  'membro de A: base é verdadeiro sem linha nenhuma');
select is(public.has_module('a4000000-0000-4000-8000-00000000000a', 'base'), true,
  'wrapper público: base verdadeiro');
select is(app.has_module('a4000000-0000-4000-8000-00000000000a', 'ai_agent'), false,
  'membro de A: ai_agent é falso sem linha');
select is(app.has_module('a4000000-0000-4000-8000-00000000000a', 'nao_existe'), false,
  'chave desconhecida é falsa');
select is(app.has_module('a4000000-0000-4000-8000-00000000000a', null), false, 'chave nula é falsa');
select is(app.has_module(null, 'base'), false, 'clínica nula é falsa');
reset role;

-- ===== plataforma liga o módulo (com sessão do u1 no contexto: updated_by = auth.uid()) =====
set local request.jwt.claims = '{"sub":"40000000-0000-4000-8000-000000000001","role":"authenticated"}';
insert into public.org_modules (organization_id, module_key, enabled, ai_allowance_cents) values
  ('a4000000-0000-4000-8000-00000000000a', 'ai_agent', true, 5000),
  ('a4000000-0000-4000-8000-00000000000a', 'web_chat', false, null);

set local role authenticated;
set local request.jwt.claims = '{"sub":"40000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(app.has_module('a4000000-0000-4000-8000-00000000000a', 'ai_agent'), true,
  'depois de ligar, ai_agent é verdadeiro para membro de A');
select is(public.has_module('a4000000-0000-4000-8000-00000000000a', 'ai_agent'), true,
  'wrapper público: ai_agent verdadeiro');
select is(app.has_module('a4000000-0000-4000-8000-00000000000a', 'web_chat'), false,
  'linha com enabled=false é falsa');
select is(app.has_module('a4000000-0000-4000-8000-00000000000a', 'auto_messages'), false,
  'módulo sem linha continua falso');
select is(app.has_module('b4000000-0000-4000-8000-00000000000b', 'ai_agent'), false,
  'membro de A não tem módulo em B (e B nem tem a linha)');

-- ===== leitura da tabela =====
select is((select count(*)::int from public.org_modules), 2, 'membro de A lê as 2 linhas de A');

-- ===== escrita pelo app: recusada =====
select throws_ok(
  $$ insert into public.org_modules (organization_id, module_key, enabled)
     values ('a4000000-0000-4000-8000-00000000000a', 'auto_messages', true) $$,
  '42501', null, 'membro de A não insere em org_modules'
);
select throws_ok(
  $$ update public.org_modules set enabled = true
      where organization_id = 'a4000000-0000-4000-8000-00000000000a' and module_key = 'web_chat' $$,
  '42501', null, 'membro de A não atualiza org_modules'
);
select throws_ok(
  $$ delete from public.org_modules where organization_id = 'a4000000-0000-4000-8000-00000000000a' $$,
  '42501', null, 'membro de A não apaga de org_modules'
);
reset role;

-- ===== isolamento =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"40000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.org_modules), 0, 'membro de B não lê linhas de A');
select is(app.has_module('a4000000-0000-4000-8000-00000000000a', 'ai_agent'), false,
  'não-membro: módulo ligado em A dá falso');
select is(app.has_module('a4000000-0000-4000-8000-00000000000a', 'base'), false,
  'não-membro: nem base de A');
select is(public.has_module('a4000000-0000-4000-8000-00000000000a', 'ai_agent'), false,
  'não-membro: wrapper também falso');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"40000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is(app.has_module('a4000000-0000-4000-8000-00000000000a', 'ai_agent'), false,
  'vínculo convidado: falso');
select is((select count(*)::int from public.org_modules), 0, 'vínculo convidado não lê linhas');
set local request.jwt.claims = '{"sub":"40000000-0000-4000-8000-000000000005","role":"authenticated"}';
select is(app.has_module('a4000000-0000-4000-8000-00000000000a', 'base'), false,
  'vínculo inativo: falso até para base');
set local request.jwt.claims = '';
select is(app.has_module('a4000000-0000-4000-8000-00000000000a', 'base'), false,
  'sem sessão (auth.uid nulo): falso');
reset role;

-- ===== usuário com duas clínicas avalia por clínica =====
set local request.jwt.claims = '{"sub":"40000000-0000-4000-8000-000000000003","role":"authenticated"}';
insert into public.org_modules (organization_id, module_key, enabled) values
  ('b4000000-0000-4000-8000-00000000000b', 'social_channels', true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"40000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is(
  array[app.has_module('a4000000-0000-4000-8000-00000000000a', 'ai_agent'),
        app.has_module('b4000000-0000-4000-8000-00000000000b', 'ai_agent'),
        app.has_module('a4000000-0000-4000-8000-00000000000a', 'social_channels'),
        app.has_module('b4000000-0000-4000-8000-00000000000b', 'social_channels')],
  array[true, false, false, true],
  'usuário em A e B: cada módulo vale só na própria clínica'
);
reset role;

-- ===== chaves imutáveis =====
select throws_ok(
  $$ update public.org_modules set organization_id = 'b4000000-0000-4000-8000-00000000000b'
      where organization_id = 'a4000000-0000-4000-8000-00000000000a' and module_key = 'ai_agent' $$,
  'P0L02', 'immutable_key', 'postgres não move módulo para outra clínica'
);
select throws_ok(
  $$ update public.org_modules set module_key = 'auto_messages'
      where organization_id = 'a4000000-0000-4000-8000-00000000000a' and module_key = 'ai_agent' $$,
  'P0L02', 'immutable_key', 'postgres não troca a chave do módulo'
);

-- ===== updated_at / updated_by =====
select is(
  (select updated_by from public.org_modules
    where organization_id = 'a4000000-0000-4000-8000-00000000000a' and module_key = 'ai_agent'),
  '40000000-0000-4000-8000-000000000001'::uuid,
  'updated_by recebe auth.uid() quando há sessão'
);
select is(
  (select updated_by from public.org_modules
    where organization_id = 'b4000000-0000-4000-8000-00000000000b' and module_key = 'social_channels'),
  '40000000-0000-4000-8000-000000000003'::uuid,
  'updated_by acompanha a sessão de cada escrita'
);
select ok(
  (select updated_at is not null from public.org_modules
    where organization_id = 'a4000000-0000-4000-8000-00000000000a' and module_key = 'ai_agent'),
  'updated_at preenchido'
);

-- ===== registro de atividades =====
select is(
  (select count(*)::int from app.audit_log
    where entity = 'public.org_modules'
      and organization_id = 'a4000000-0000-4000-8000-00000000000a'
      and action = 'insert' and after ->> 'module_key' = 'ai_agent'),
  1,
  'a ligação do módulo aparece em app.audit_log'
);
update public.org_modules set enabled = false
 where organization_id = 'a4000000-0000-4000-8000-00000000000a' and module_key = 'ai_agent';
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.org_modules' and action = 'update'
             and organization_id = 'a4000000-0000-4000-8000-00000000000a'
             and 'enabled' = any (changed_fields)
             and before ->> 'enabled' = 'true' and after ->> 'enabled' = 'false'),
  'o desligamento aparece com antes e depois'
);

select * from finish();
rollback;
