-- Tarefa 1.32-E: falha de login sem encher o registro de atividades.
-- app.auth_failure_buckets conta as tentativas por e-mail (só o sha256) numa janela de 15 min;
-- public.auth_failure_note diz se a tentativa vira linha no registro (1ª do e-mail na janela e
-- teto global de 200 por hora). Acima do teto: uma linha login_failed_flood por hora, mas a 1ª
-- falha (na janela) contra conta que EXISTE continua virando linha: um ataque com e-mails
-- inventados não esconde o ataque a uma conta de verdade (achado da revisão de segurança).
-- Só service_role chama; ninguém do app lê a tabela. Tabela sem organization_id: é de antes do
-- login (não há clínica), por isso fica fora da lista de isolamento.

begin;

select plan(21);

-- ---------------------------------------------------------------------------
-- Acesso: anon e authenticated não leem a tabela nem chamam a função.
-- ---------------------------------------------------------------------------
select has_table('app', 'auth_failure_buckets', 'tabela do contador existe');
select ok(
  not has_table_privilege('authenticated', 'app.auth_failure_buckets', 'SELECT, INSERT, UPDATE, DELETE')
  and not has_table_privilege('anon', 'app.auth_failure_buckets', 'SELECT, INSERT, UPDATE, DELETE'),
  'ninguém do app lê nem escreve app.auth_failure_buckets'
);
select ok(
  not has_function_privilege('authenticated', 'public.auth_failure_note(text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.auth_failure_note(text)', 'EXECUTE'),
  'authenticated e anon não executam auth_failure_note'
);
select ok(
  has_function_privilege('service_role', 'public.auth_failure_note(text)', 'EXECUTE'),
  'service_role executa auth_failure_note'
);
select is(
  (select p.prosecdef from pg_proc p where p.oid = 'public.auth_failure_note(text)'::regprocedure),
  true,
  'função é security definer'
);
select ok(
  (select p.proconfig @> array['search_path=""'] from pg_proc p
    where p.oid = 'public.auth_failure_note(text)'::regprocedure),
  'função com search_path vazio'
);
select hasnt_column('app', 'auth_failure_buckets', 'email', 'a tabela não guarda e-mail em texto');

-- ---------------------------------------------------------------------------
-- Janela de 15 minutos por e-mail.
-- ---------------------------------------------------------------------------
set local role service_role;
select is(public.auth_failure_note(repeat('a', 64)), true, '1ª falha do e-mail vira linha');
select is(public.auth_failure_note(repeat('a', 64)), false, '2ª falha em 15 min não vira linha');
select is(public.auth_failure_note(repeat('b', 64)), true, 'outro e-mail tem janela própria');
select throws_ok(
  $$ select public.auth_failure_note('nao-e-hash') $$,
  '22023', 'invalid_request', 'hash que não é sha256 em hexadecimal é recusado'
);
reset role;

select is(
  (select attempts from app.auth_failure_buckets where email_sha256 = repeat('a', 64)),
  2,
  'as tentativas que não viram linha ficam contadas'
);

update app.auth_failure_buckets set window_start = now() - interval '16 minutes'
 where email_sha256 = repeat('a', 64);
set local role service_role;
select is(public.auth_failure_note(repeat('a', 64)), true, 'passados 15 min, volta a virar linha');
reset role;

-- Linhas com mais de 30 dias saem.
insert into app.auth_failure_buckets (email_sha256, window_start, attempts)
  values (repeat('c', 64), now() - interval '31 days', 5);
set local role service_role;
select public.auth_failure_note(repeat('d', 64));
reset role;
select is(
  (select count(*)::int from app.auth_failure_buckets where email_sha256 = repeat('c', 64)),
  0,
  'contadores com mais de 30 dias são apagados'
);

-- ---------------------------------------------------------------------------
-- Teto global: 200 linhas por hora na plataforma.
-- ---------------------------------------------------------------------------
delete from app.auth_failure_buckets;
insert into app.auth_failure_buckets (email_sha256, window_start, attempts)
select encode(extensions.digest('flood' || g::text, 'sha256'), 'hex'), now() - interval '10 minutes', 1
  from generate_series(1, 200) g;

set local role service_role;
select is(public.auth_failure_note(repeat('e', 64)), false, 'acima do teto, e-mail novo não vira linha');
reset role;
select is(
  (select count(*)::int from app.audit_log
    where action = 'login_failed_flood' and occurred_at > now() - interval '1 hour'),
  1,
  'acima do teto grava uma linha login_failed_flood'
);

set local role service_role;
select public.auth_failure_note(repeat('f', 64));
reset role;
select is(
  (select count(*)::int from app.audit_log
    where action = 'login_failed_flood' and occurred_at > now() - interval '1 hour'),
  1,
  'só uma linha login_failed_flood por hora'
);
select is(
  (select metadata from app.audit_log where action = 'login_failed_flood' limit 1) ? 'email_sha256',
  false,
  'a linha de excesso não leva e-mail nem hash'
);

-- Acima do teto, conta que existe continua registrada (1ª da janela).
insert into auth.users (id, email) values
  ('38500000-0000-4000-8000-000000000001', 'Conta.Real@Teste385.local');
set local role service_role;
select is(
  public.auth_failure_note(encode(extensions.digest('conta.real@teste385.local', 'sha256'), 'hex')),
  true,
  'acima do teto, a 1ª falha contra conta que existe ainda vira linha'
);
select is(
  public.auth_failure_note(encode(extensions.digest('conta.real@teste385.local', 'sha256'), 'hex')),
  false,
  'e as repetidas na janela continuam só no contador'
);
reset role;
update auth.users set deleted_at = now() where id = '38500000-0000-4000-8000-000000000001';
delete from app.auth_failure_buckets
 where email_sha256 = encode(extensions.digest('conta.real@teste385.local', 'sha256'), 'hex');
set local role service_role;
select is(
  public.auth_failure_note(encode(extensions.digest('conta.real@teste385.local', 'sha256'), 'hex')),
  false,
  'conta apagada conta como e-mail inventado acima do teto'
);
reset role;

select * from finish();
rollback;
