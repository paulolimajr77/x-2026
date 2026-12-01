-- Trava de moeda: depois de currency_locked_at preenchido, país e moeda não mudam.
begin;
select plan(9);

insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('c0000000-0000-4000-8000-00000000000c', 'Clínica C', 'teste-011-c', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo');

-- Sem trava: troca de moeda e país passa.
select lives_ok(
  $$ update public.organizations set currency = 'EUR' where id = 'c0000000-0000-4000-8000-00000000000c' $$,
  'sem trava, mudar currency passa'
);
select lives_ok(
  $$ update public.organizations set country = 'PT' where id = 'c0000000-0000-4000-8000-00000000000c' $$,
  'sem trava, mudar country passa'
);

-- Liga a trava.
update public.organizations set currency_locked_at = now() where id = 'c0000000-0000-4000-8000-00000000000c';

select throws_ok(
  $$ update public.organizations set currency = 'BRL' where id = 'c0000000-0000-4000-8000-00000000000c' $$,
  'P0L01', 'currency_locked',
  'com trava, mudar currency lança currency_locked'
);
select throws_ok(
  $$ update public.organizations set country = 'BR' where id = 'c0000000-0000-4000-8000-00000000000c' $$,
  'P0L01', 'currency_locked',
  'com trava, mudar country lança currency_locked'
);
select throws_ok(
  $$ update public.organizations set currency_locked_at = null where id = 'c0000000-0000-4000-8000-00000000000c' $$,
  'P0L01', 'currency_locked',
  'com trava, desligar a trava lança currency_locked'
);
select lives_ok(
  $$ update public.organizations set name = 'Clínica C renomeada' where id = 'c0000000-0000-4000-8000-00000000000c' $$,
  'com trava, mudar name passa'
);
select lives_ok(
  $$ update public.organizations set currency = 'EUR', country = 'PT' where id = 'c0000000-0000-4000-8000-00000000000c' $$,
  'com trava, update que repete os mesmos valores passa'
);
select is(
  (select currency || '/' || country from public.organizations where id = 'c0000000-0000-4000-8000-00000000000c'),
  'EUR/PT',
  'moeda e país seguem os de antes da trava'
);

select has_trigger('public', 'organizations', 'zz_guard_currency_lock', 'gatilho da trava se chama zz_guard_currency_lock (roda por último)');

select * from finish();
rollback;
