-- Formulário "Nova clínica" (0.10-fix): pergunta "esse e-mail já tem conta?", só para
-- administrador da plataforma com MFA. Tudo em begin/rollback.
begin;
select plan(12);

insert into auth.users (id, email) values
  ('15500000-0000-4000-8000-000000000001', 'plataforma@teste155.local'),
  ('15500000-0000-4000-8000-000000000002', 'comum@teste155.local'),
  ('15500000-0000-4000-8000-000000000003', 'Dona.Maiuscula@Teste155.local');
insert into auth.users (id, email, deleted_at) values
  ('15500000-0000-4000-8000-000000000004', 'apagada@teste155.local', now());

insert into public.platform_admins (user_id, reason)
  values ('15500000-0000-4000-8000-000000000001', 'teste 155');

select ok(
  not has_function_privilege('anon', 'public.platform_email_has_account(text)', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.platform_email_has_account(text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.platform_email_has_account(text)', 'EXECUTE'),
  'só authenticated executa (a função confere o administrador por dentro)'
);
select ok(
  (select p.prosecdef and coalesce(p.proconfig, '{}') @> array['search_path=""']
     from pg_proc p where p.oid = 'public.platform_email_has_account(text)'::regprocedure),
  'é security definer com search_path vazio'
);

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '15500000-0000-4000-8000-000000000002', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(
  $$ select public.platform_email_has_account('plataforma@teste155.local') $$,
  '42501', 'platform_admin_required', 'usuário comum recebe erro, mesmo com aal2'
);
select set_config('request.jwt.claims', json_build_object('sub', '15500000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select throws_ok(
  $$ select public.platform_email_has_account('comum@teste155.local') $$,
  '42501', 'platform_admin_required', 'administrador sem MFA recebe erro'
);
reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;
select throws_ok(
  $$ select public.platform_email_has_account('comum@teste155.local') $$,
  '42501', null, 'anon não executa'
);
reset role;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '15500000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is(public.platform_email_has_account('comum@teste155.local'), true, 'e-mail com conta: verdadeiro');
select is(public.platform_email_has_account('COMUM@Teste155.LOCAL'), true, 'não diferencia maiúsculas no que foi digitado');
select is(public.platform_email_has_account('dona.maiuscula@teste155.local'), true, 'nem no que está gravado');
select is(public.platform_email_has_account('  comum@teste155.local  '), true, 'ignora espaço nas pontas');
select is(public.platform_email_has_account('ninguem@teste155.local'), false, 'e-mail sem conta: falso');
select is(public.platform_email_has_account('apagada@teste155.local'), false, 'conta apagada não conta');
select is(public.platform_email_has_account(null), false, 'sem e-mail: falso');
reset role;

select * from finish();
rollback;
