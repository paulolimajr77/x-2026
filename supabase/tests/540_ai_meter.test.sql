-- Tarefa 2.7: medidor e orçamento da IA (preços, uso, reserva da cota, avisos). Clínicas A e B,
-- mais C e D (mês no fuso) e E, F e G (avisos). Tudo dentro de begin/rollback; UUIDs fixos.
begin;
select plan(95);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres)
-- ---------------------------------------------------------------------------
create function pg_temp.org(p_l text) returns uuid language sql immutable as $$
  select ('a5400000-0000-4000-8000-00000000000' || p_l)::uuid
$$;
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users, status)
select pg_temp.org(l), 'Clínica ' || upper(l), 'teste-540-' || l,
       case when tz = 'Europe/Lisbon' then 'PT' else 'BR' end,
       case when tz = 'Europe/Lisbon' then 'EUR' else 'BRL' end,
       case when tz = 'Europe/Lisbon' then 'pt-PT' else 'pt-BR' end, tz, 30, 'active'
  from (values ('a', 'Europe/Lisbon'), ('b', 'America/Sao_Paulo'), ('c', 'Europe/Lisbon'),
               ('d', 'America/Sao_Paulo'), ('e', 'Europe/Lisbon'), ('f', 'Europe/Lisbon'),
               ('0', 'Europe/Lisbon')) v(l, tz);
-- US$ 1,00 = 100 centavos = 1.000.000 micros. B nasce sem cota; "0" é a clínica G.
update public.organizations set ai_monthly_allowance_cents = 100
 where id in (pg_temp.org('a'), pg_temp.org('c'), pg_temp.org('e'), pg_temp.org('f'),
              pg_temp.org('0'));
select app.seed_default_roles(id) from public.organizations where slug like 'teste-540-%';
insert into public.org_modules (organization_id, module_key, enabled)
select pg_temp.org(l), m, true
  from (values ('a', 'ai_agent'), ('a', 'ai_records'), ('b', 'ai_agent')) v(l, m);

-- 01 admin A · 02 só agents_view A · 03 só usage_view A · 04 admin B · 06 plataforma.
insert into auth.users (id, email)
select ('54000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste540.local'
  from unnest(array['01', '02', '03', '04', '06']) as n;
insert into public.platform_admins (user_id, reason)
  values ('54000000-0000-4000-8000-000000000006', 'teste 540');
insert into public.roles (id, organization_id, name) values
  ('c5400000-0000-4000-8000-000000000002', pg_temp.org('a'), 'Vê agentes'),
  ('c5400000-0000-4000-8000-000000000003', pg_temp.org('a'), 'Vê consumo');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('c5400000-0000-4000-8000-000000000002', pg_temp.org('a'), 'ai_channels.agents_view'),
  ('c5400000-0000-4000-8000-000000000003', pg_temp.org('a'), 'ai_channels.usage_view');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select pg_temp.org(v.o), ('54000000-0000-4000-8000-0000000000' || v.u)::uuid,
       'administrative', 'active', r.id
  from (values ('a', '01', null), ('a', '02', 'Vê agentes'), ('a', '03', 'Vê consumo'),
               ('b', '04', null)) as v(o, u, role)
  join public.roles r on r.organization_id = pg_temp.org(v.o)
   and case when v.role is null then r.is_protected else r.name = v.role end;

create function pg_temp.act_as(p_user text, p_aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '54000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated',
    'aal', p_aal)::text, true)
$$;
create function pg_temp.svc() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true)
$$;
-- Uma célula de texto; erro vira texto (cada asserção falha sozinha em vez de abortar o arquivo).
create function pg_temp.val(p_sql text) returns text language plpgsql as $$
declare
  v text;
begin
  execute p_sql into v;
  return v;
exception when others then
  return 'ERRO ' || sqlstate || ': ' || sqlerrm;
end;
$$;
-- 'ok' ou 'SQLSTATE mensagem'.
create function pg_temp.code(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end;
$$;
create function pg_temp.reserve(p_l text, p_micros bigint) returns text language sql as $$
  select pg_temp.val(format('select outcome from public.ai_reserve(%L, %s)',
    pg_temp.org(p_l), p_micros))
$$;
create function pg_temp.usage_json(p_source text, p_cost bigint, p_status text default 'ok',
  p_error text default null) returns jsonb language sql immutable as $$
  select jsonb_build_object('point', 'agent_turn', 'purpose', 'turn', 'source', p_source,
    'provider', 'openai', 'model', 'modelo-a', 'input_tokens', 1000, 'output_tokens', 500,
    'cached_tokens', 0, 'cost_micros', p_cost, 'latency_ms', 10, 'status', p_status,
    'error_code', p_error)
$$;
-- 'aviso|gasto|cota' do acerto.
create function pg_temp.settle(p_l text, p_usage jsonb, p_res text default null)
returns text language sql as $$
  select pg_temp.val(format(
    'select concat_ws(''|'', coalesce(r ->> ''alert'', ''-''), r ->> ''used_micros'',
       r ->> ''allowance_usd_cents'') from public.ai_settle(%L, %L, %L) r',
    pg_temp.org(p_l), p_res, p_usage))
$$;
create function pg_temp.fallback(p_l text, p_source text, p_cred uuid) returns text language sql as $$
  select pg_temp.val(format(
    'select concat_ws(''|'', r ->> ''first_today'', coalesce(r ->> ''label'', ''-''))
       from public.ai_note_fallback(%L, %L, ''invalid_key'', %L) r',
    pg_temp.org(p_l), p_source, p_cred))
$$;
-- Aviso aceso na tela: 'fonte|motivo|nome da chave'.
create function pg_temp.notice(p_l text) returns text language sql as $$
  select pg_temp.val(format(
    'select concat_ws(''|'', coalesce(notice_source, ''-''), coalesce(notice_reason, ''-''),
       coalesce(notice_label, ''-'')) from public.ai_budget_status(%L)', pg_temp.org(p_l)))
$$;
create function pg_temp.spend(p_l text, p_source text, p_cost bigint, p_at timestamptz default now(),
  p_point text default 'agent_turn', p_module text default 'ai_agent') returns text language sql as $$
  select pg_temp.code(format(
    'insert into public.ai_usage (organization_id, occurred_at, point, module_key, purpose, source,
       status, cost_micros) values (%L, %L, %L, %L, ''turn'', %L, ''ok'', %s)',
    pg_temp.org(p_l), p_at, p_point, p_module, p_source, p_cost))
$$;
create function pg_temp.used(p_l text, p_at timestamptz default now()) returns text
language sql as $$
  select pg_temp.val(format('select app.ai_month_used(%L, %L)::text', pg_temp.org(p_l), p_at))
$$;
create function pg_temp.price(p_model text, p_input bigint default 2500000) returns text
language sql as $$
  select pg_temp.code(format(
    'select public.platform_set_ai_price(''openai'', %L, %s, 5000000, null, null, null, null, null)',
    p_model, p_input))
$$;
create function pg_temp.choose(p_model text, p_verified boolean default false) returns text
language sql as $$
  select pg_temp.code(format(
    'select public.platform_set_ai_choice(%L, null, ''e5400000-0000-4000-8000-000000000001'', %L, %L)',
    pg_temp.org('a'), p_model, p_verified))
$$;
grant execute on function pg_temp.org(text), pg_temp.act_as(text, text), pg_temp.svc(),
  pg_temp.val(text), pg_temp.code(text), pg_temp.reserve(text, bigint),
  pg_temp.usage_json(text, bigint, text, text), pg_temp.settle(text, jsonb, text),
  pg_temp.fallback(text, text, uuid), pg_temp.notice(text), pg_temp.price(text, bigint),
  pg_temp.choose(text, boolean)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Esquema, travas e privilégios
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select count(*)::text from pg_class
    where oid in (to_regclass('public.ai_usage'), to_regclass('app.ai_model_prices'),
                  to_regclass('app.ai_reservations'), to_regclass('app.ai_budget_alerts'),
                  to_regclass('app.ai_fallback_notices'))
      and relrowsecurity $$), '5', 'as 5 tabelas novas existem com RLS ligada');
select is(pg_temp.val($$ select string_agg(t, ',') from unnest(array['public.ai_usage',
      'app.ai_reservations', 'app.ai_budget_alerts', 'app.ai_fallback_notices']) t
    where not exists (select 1 from pg_trigger g
      where g.tgrelid = to_regclass(t) and g.tgname = 'zz_guard_immutable_keys') $$),
  null, 'toda tabela nova com dado de clínica tem zz_guard_immutable_keys');
select is(pg_temp.val($$ select string_agg(r, ',' order by r) from unnest(array['authenticated', 'service_role']) r
   where has_table_privilege(r, 'public.ai_usage', 'SELECT')
     and not has_table_privilege(r, 'public.ai_usage', 'INSERT, UPDATE, DELETE, TRUNCATE')
     and not has_table_privilege('anon', 'public.ai_usage', 'SELECT, INSERT, UPDATE, DELETE') $$),
  'authenticated,service_role', 'ai_usage: só SELECT (só ai_settle grava); anon nada');
select is(pg_temp.val($$ select count(*)::text
    from unnest(array['app.ai_model_prices', 'app.ai_reservations', 'app.ai_budget_alerts',
                      'app.ai_fallback_notices']) t
    cross join unnest(array['anon', 'authenticated', 'service_role']) r
   where has_table_privilege(r, t, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') $$),
  '0', 'ninguém do app tem privilégio nas tabelas app.ai_*');
select is(pg_temp.val($$ select string_agg(f, ',') from unnest(array[
      'public.ai_reserve(uuid,bigint)', 'public.ai_settle(uuid,uuid,jsonb)',
      'public.ai_note_fallback(uuid,text,text,uuid)', 'public.ai_alert_recipients(uuid)',
      'public.ai_price_of(text,text)']) f
   where not coalesce((select p.prosecdef
           and has_function_privilege('service_role', p.oid, 'EXECUTE')
           and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
           and not has_function_privilege('anon', p.oid, 'EXECUTE')
         from pg_proc p where p.oid = to_regprocedure(f)), false) $$),
  null, 'funções do servidor: security definer e só service_role');
select is(pg_temp.val($$ select string_agg(f, ',') from unnest(array[
      'public.ai_budget_status(uuid)', 'public.platform_ai_usage(uuid)',
      'public.platform_set_ai_price(text,text,bigint,bigint,bigint,integer,bigint,bigint,bigint)',
      'public.platform_delete_ai_price(text,text)', 'public.platform_list_ai_prices()',
      'public.platform_set_ai_choice(uuid,text,uuid,text,boolean)',
      'public.platform_ai_choices_of(uuid)', 'public.ai_included_overview(uuid)']) f
   where not coalesce((select p.prosecdef
           and has_function_privilege('authenticated', p.oid, 'EXECUTE')
           and not has_function_privilege('anon', p.oid, 'EXECUTE')
         from pg_proc p where p.oid = to_regprocedure(f)), false) $$),
  null, 'funções de tela: security definer, com authenticated e sem anon');

set local role authenticated;
select pg_temp.act_as('01', 'aal2');
select is(left(pg_temp.code(c), 5), '42501', 'administrador da clínica não faz: ' || label)
  from (values
    ('ai_reserve', $$ select * from public.ai_reserve(pg_temp.org('a'), 1) $$),
    ('ai_settle', $$ select public.ai_settle(pg_temp.org('a'), null, pg_temp.usage_json('own', 1)) $$),
    ('ai_note_fallback', $$ select public.ai_note_fallback(pg_temp.org('a'), 'own', 'invalid_key', null) $$),
    ('ai_alert_recipients', $$ select * from public.ai_alert_recipients(pg_temp.org('a')) $$),
    ('ai_price_of', $$ select * from public.ai_price_of('openai', 'modelo-a') $$),
    ('ler app.ai_model_prices', $$ select * from app.ai_model_prices $$),
    ('ler app.ai_reservations', $$ select * from app.ai_reservations $$),
    ('ler app.ai_budget_alerts', $$ select * from app.ai_budget_alerts $$),
    ('ler app.ai_fallback_notices', $$ select * from app.ai_fallback_notices $$)
  ) as v(label, c);

-- ---------------------------------------------------------------------------
-- Preços: só o administrador da plataforma
-- ---------------------------------------------------------------------------
select is(substr(pg_temp.code(c), 1, 5) || '|' || substr(pg_temp.code(c), 7),
    '42501|platform_admin_required', 'admin da clínica não faz: ' || label)
  from (values
    ('gravar preço', $$ select public.platform_set_ai_price('openai', 'modelo-a', 1, 1, null, null, null, null, null) $$),
    ('apagar preço', $$ select public.platform_delete_ai_price('openai', 'modelo-a') $$),
    ('listar preços', $$ select * from public.platform_list_ai_prices() $$),
    ('uso de uma clínica', $$ select * from public.platform_ai_usage(pg_temp.org('a')) $$)
  ) as v(label, c);
select pg_temp.act_as('06', 'aal1');
select is(substr(pg_temp.price('modelo-a'), 7), 'platform_admin_required',
  'plataforma sem MFA não grava preço');
select pg_temp.act_as('06', 'aal2');
select is(pg_temp.price('modelo-a', 1), 'ok', 'plataforma grava o preço');
select is(pg_temp.price('modelo-a'), 'ok', 'gravar de novo atualiza');
select is(pg_temp.price('modelo-b'), 'ok', 'segundo modelo');
select is(pg_temp.val($$ select string_agg(concat_ws('|', provider, model, input_micros_per_mtok,
      output_micros_per_mtok, coalesce(cached_input_micros_per_mtok::text, '-')), ';' order by model)
    from public.platform_list_ai_prices() where model in ('modelo-a', 'modelo-b') $$),
  'openai|modelo-a|2500000|5000000|-;openai|modelo-b|2500000|5000000|-', 'lista os preços');

set local role service_role;
select pg_temp.svc();
select is(pg_temp.val($$ select concat_ws('|', input_micros_per_mtok, output_micros_per_mtok,
      coalesce(long_threshold_tokens::text, '-')) from public.ai_price_of('openai', 'modelo-a') $$),
  '2500000|5000000|-', 'ai_price_of devolve o preço');
select is(pg_temp.val($$ select count(*)::text from public.ai_price_of('anthropic', 'modelo-a') $$),
  '0', 'preço é por provedor e modelo');

-- ---------------------------------------------------------------------------
-- IA incluída exige preço; verified_at; priced
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('06', 'aal2');
select is(pg_temp.code($$ select public.platform_save_ai_credential(pg_temp.org('a'),
    'e5400000-0000-4000-8000-000000000001', 'Incluída', 'openai', 'v1.aaa.bbb.INC', 'plat', null) $$),
  'ok', 'preparação: chave incluída de A');
select is(pg_temp.code($$ select public.platform_record_ai_test(pg_temp.org('a'),
    'e5400000-0000-4000-8000-000000000001', 'ok', array['modelo-a', 'sem-preco']) $$),
  'ok', 'preparação: chave testada');
select is(substr(pg_temp.choose('sem-preco'), 7), 'price_required',
  'IA incluída recusa modelo sem preço');
select is(pg_temp.choose('modelo-a'), 'ok', 'aceita modelo com preço');
reset role;
select is(pg_temp.val($$ select (verified_at is null)::text from app.org_platform_ai_choices
    where organization_id = pg_temp.org('a') $$), 'true', 'sem p_verified não marca verificado');
set local role authenticated;
select is(pg_temp.choose('modelo-a', true), 'ok', 'escolha verificada');
reset role;
select is(pg_temp.val($$ select (verified_at is not null)::text from app.org_platform_ai_choices
    where organization_id = pg_temp.org('a') $$), 'true', 'p_verified grava verified_at');
set local role authenticated;
select is(pg_temp.val($$ select priced::text from public.platform_ai_choices_of(pg_temp.org('a')) $$),
  'true', 'platform_ai_choices_of.priced');
select pg_temp.act_as('01');
select is(pg_temp.val($$ select priced::text from public.ai_included_overview(pg_temp.org('a')) $$),
  'true', 'ai_included_overview.priced');
select pg_temp.act_as('06', 'aal2');
select is(pg_temp.code($$ select public.platform_delete_ai_price('openai', 'modelo-a') $$), 'ok',
  'plataforma apaga o preço');
select is(pg_temp.val($$ select priced::text from public.platform_ai_choices_of(pg_temp.org('a')) $$),
  'false', 'sem preço: platform_ai_choices_of.priced falso');
select pg_temp.act_as('01');
select is(pg_temp.val($$ select priced::text from public.ai_included_overview(pg_temp.org('a')) $$),
  'false', 'sem preço: ai_included_overview.priced falso');

-- ---------------------------------------------------------------------------
-- Cota: reserva
-- ---------------------------------------------------------------------------
set local role service_role;
select pg_temp.svc();
select is(substr(pg_temp.code($$ select * from public.ai_reserve(pg_temp.org('a'), -1) $$), 7),
  'invalid_estimate', 'estimativa negativa é recusada');
select is(pg_temp.reserve('b', 1), 'no_allowance', 'cota nula: no_allowance');
reset role;
update public.organizations set ai_monthly_allowance_cents = 0 where id = pg_temp.org('b');
set local role service_role;
select is(pg_temp.reserve('b', 1), 'no_allowance', 'cota zero: no_allowance');
select is(pg_temp.reserve('a', 600000), 'ok', 'cabe na cota');
select is(pg_temp.reserve('a', 500000), 'budget_exhausted', 'reserva aberta conta');
reset role;
update public.organizations set ai_monthly_allowance_cents = 100 where id = pg_temp.org('b');
set local role service_role;
select is(pg_temp.reserve('b', 1000000), 'ok', 'a reserva de A não consome a cota de B');
reset role;
select where pg_temp.code($$ update app.ai_reservations set created_at = now() - interval '9 minutes'
   where organization_id = pg_temp.org('a') $$) is null;
set local role service_role;
select is(pg_temp.reserve('a', 500000), 'budget_exhausted', 'reserva de 9 minutos ainda conta');
reset role;
select where pg_temp.code($$ update app.ai_reservations set created_at = now() - interval '11 minutes'
   where organization_id = pg_temp.org('a') $$) is null;
set local role service_role;
select is(pg_temp.reserve('a', 500000), 'ok', 'reserva de mais de 10 minutos não conta');
reset role;
select where pg_temp.code($$ delete from app.ai_reservations where organization_id = pg_temp.org('a') $$) is null;

select is(pg_temp.spend('a', 'included', 900000), 'ok', 'preparação: gasto do agente');
select is(pg_temp.spend('a', 'included', 50000, now(), 'records_draft', 'ai_records'), 'ok',
  'preparação: gasto de outro módulo');
select is(pg_temp.spend('a', 'own', 500000), 'ok', 'preparação: gasto com chave própria');
select is(pg_temp.used('a'), '950000', 'módulos somam na mesma cota; só a IA incluída consome');
set local role service_role;
select is(pg_temp.reserve('a', 60000), 'budget_exhausted', 'gasto de dois módulos estoura a cota');
select is(pg_temp.reserve('a', 50000), 'ok', 'o que cabe exatamente passa (chave própria não consome)');

-- ---------------------------------------------------------------------------
-- Mês no fuso da clínica
-- ---------------------------------------------------------------------------
reset role;
-- C (Lisboa): 31/01 23h30 UTC é janeiro; 30/06 23h30 UTC já é julho (verão, UTC+1).
select where pg_temp.spend('c', 'included', 100, '2026-01-31 23:30+00') is null;
select where pg_temp.spend('c', 'included', 20, '2026-02-01 00:30+00') is null;
select where pg_temp.spend('c', 'included', 3, '2026-06-30 23:30+00') is null;
select is(pg_temp.used('c', '2026-01-15 12:00+00'), '100', 'Lisboa: 31/01 23h30 UTC é janeiro');
select is(pg_temp.used('c', '2026-02-15 12:00+00'), '20', 'janeiro não passa para fevereiro');
select is(pg_temp.used('c', '2026-07-15 12:00+00'), '3', 'Lisboa no verão: 30/06 23h30 UTC é julho');
select is(pg_temp.used('c', '2026-06-15 12:00+00'), '0', '... e não é junho');
-- D (São Paulo, UTC-3): 01/02 02h UTC ainda é 31/01; 01/02 03h UTC é fevereiro.
select where pg_temp.spend('d', 'included', 100, '2026-02-01 02:00+00') is null;
select where pg_temp.spend('d', 'included', 20, '2026-02-01 03:00+00') is null;
select is(pg_temp.used('d', '2026-01-15 12:00+00'), '100', 'São Paulo: 01/02 02h UTC é janeiro');
select is(pg_temp.used('d', '2026-02-15 12:00+00'), '20', 'São Paulo: 01/02 03h UTC é fevereiro');
select where pg_temp.spend('c', 'included', 1000000, now() - interval '40 days') is null;
set local role service_role;
select is(pg_temp.reserve('c', 1000000), 'ok', 'o gasto do mês passado não ocupa a cota deste mês');

-- ---------------------------------------------------------------------------
-- Acerto e avisos de 80% e 100%
-- ---------------------------------------------------------------------------
select set_config('t.res', pg_temp.val($$ select reservation_id::text
    from public.ai_reserve(pg_temp.org('e'), 100000) $$), true);
-- Acerto de OUTRA clínica com a reserva de E não a fecha.
select where pg_temp.settle('f', pg_temp.usage_json('own', 1), current_setting('t.res')) is null;
reset role;
select is(pg_temp.val($$ select (settled_at is null)::text from app.ai_reservations
    where organization_id = pg_temp.org('e') $$), 'true', 'B não fecha reserva de outra clínica');
set local role service_role;
select is(pg_temp.settle('e', pg_temp.usage_json('included', 700000), current_setting('t.res')),
  '-|700000|100', '70%: sem aviso; devolve gasto e cota');
reset role;
select is(pg_temp.val($$ select (settled_at is not null)::text from app.ai_reservations
    where organization_id = pg_temp.org('e') $$), 'true', 'ai_settle fecha a reserva');
select is(pg_temp.val($$ select concat_ws('|', point, module_key, purpose, source, provider, model,
      input_tokens, output_tokens, cached_tokens, cost_micros, latency_ms, status)
    from public.ai_usage where organization_id = pg_temp.org('e') $$),
  'agent_turn|ai_agent|turn|included|openai|modelo-a|1000|500|0|700000|10|ok',
  'a linha de uso tem o que veio, com o módulo do ponto');
set local role service_role;
select is(pg_temp.reserve('e', 300000), 'ok', 'reserva fechada deixa de contar');
select is(pg_temp.settle('e', pg_temp.usage_json('own', 5000000)), '-|700000|100',
  'chave própria não consome cota nem avisa');
select is(pg_temp.settle('e', pg_temp.usage_json('included', 100000)), '80|800000|100', 'aviso de 80%');
select is(pg_temp.settle('e', pg_temp.usage_json('included', 1)), '-|800001|100',
  'o de 80% só uma vez no mês');
select is(pg_temp.settle('e', pg_temp.usage_json('included', 0, 'blocked', 'budget_exhausted')),
  '100|800001|100', 'recusa por cota com gasto a partir de 80% dispara o de 100%');
select is(pg_temp.settle('e', pg_temp.usage_json('included', 0, 'blocked', 'budget_exhausted')),
  '-|800001|100', 'o de 100% só uma vez');
select is(pg_temp.settle('f', pg_temp.usage_json('included', 1000000)), '100|1000000|100',
  'gastou tudo de uma vez: 100%');
select is(pg_temp.settle('f', pg_temp.usage_json('included', 1)), '-|1000001|100',
  'quem pulou para 100% não recebe o de 80% depois');
select is(pg_temp.settle('0', pg_temp.usage_json('included', 0, 'blocked', 'budget_exhausted')),
  '-|0|100', 'recusa com gasto abaixo de 80% não avisa');
reset role;
select is(pg_temp.val($$ select count(*)::text from app.audit_log
    where organization_id = pg_temp.org('e') and entity = 'public.ai_usage' and entity_id = 'budget' $$),
  '2', 'os dois avisos ficam registrados');

-- ---------------------------------------------------------------------------
-- Queda por falha de conta
-- ---------------------------------------------------------------------------
insert into public.ai_credentials (id, organization_id, provider, label, key_last4, terms_ack_at)
values ('d5400000-0000-4000-8000-00000000000a', pg_temp.org('a'), 'openai', 'Principal', 'aaaa', now()),
       ('d5400000-0000-4000-8000-00000000000b', pg_temp.org('b'), 'openai', 'Segredo da B', 'bbbb', now());
set local role service_role;
select is(pg_temp.fallback('a', 'own', 'd5400000-0000-4000-8000-00000000000a'), 'true|Principal',
  'primeira queda do dia, com o nome da chave própria');
select is(pg_temp.fallback('a', 'own', 'd5400000-0000-4000-8000-00000000000a'), 'false|Principal',
  'a segunda do mesmo dia não é a primeira');
select is(pg_temp.fallback('a', 'included', 'd5400000-0000-4000-8000-00000000000a'), 'true|-',
  'a IA incluída tem o seu próprio aviso e nunca mostra nome');
select is(pg_temp.fallback('b', 'own', 'd5400000-0000-4000-8000-00000000000a'), 'true|-',
  'B pedindo a chave de A não recebe o nome');
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.notice('a'), 'own|invalid_key|Principal', 'o aviso da chave própria vem primeiro');
set local role service_role;
select pg_temp.svc();
select where pg_temp.settle('a', pg_temp.usage_json('own', 1, 'error', 'invalid_key')) is null;
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.notice('a'), 'own|invalid_key|Principal', 'erro não limpa o aviso');
set local role service_role;
select pg_temp.svc();
select where pg_temp.settle('a', pg_temp.usage_json('own', 1)) is null;
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.notice('a'), '-|-|-',
  'ok da fonte própria limpa o dela; o da IA incluída a clínica não vê');
-- A clínica não vê o da incluída: a prova de que ele existe e some é pela consulta da plataforma.
reset role;
select is((select notice_source from app.ai_month_stats(pg_temp.org('a'))), 'included',
  'a plataforma vê o aviso da IA incluída');
set local role service_role;
select pg_temp.svc();
select where pg_temp.settle('a', pg_temp.usage_json('included', 0)) is null;
reset role;
select is((select notice_source from app.ai_month_stats(pg_temp.org('a'))), null,
  'ok da IA incluída limpa o dela');

-- ---------------------------------------------------------------------------
-- Destinatários dos avisos
-- ---------------------------------------------------------------------------
set local role service_role;
select pg_temp.svc();
select is(pg_temp.val($$ select string_agg(concat_ws('|', email, locale, clinic_name), ';')
    from public.ai_alert_recipients(pg_temp.org('a')) $$),
  'u01@teste540.local|pt-PT|Clínica A', 'só os administradores ativos da própria clínica');

-- ---------------------------------------------------------------------------
-- Quem lê o consumo (A e B)
-- ---------------------------------------------------------------------------
reset role;
select where pg_temp.spend('b', 'included', 7) is null;
set local role authenticated;
select pg_temp.act_as('03');
select is(pg_temp.val($$ select concat_ws('|', (count(*) > 0)::text,
      bool_and(organization_id = pg_temp.org('a'))::text) from public.ai_usage $$),
  'true|true', 'usage_view lê o uso da própria clínica e só dela');
select is(pg_temp.val($$ select concat_ws('|', allowance_usd_cents, included_used_micros)
    from public.ai_budget_status(pg_temp.org('a')) $$), '100|950000', 'usage_view vê os valores');
select is(left(pg_temp.val($$ select allowance_usd_cents::text from public.ai_budget_status(pg_temp.org('b')) $$), 10),
  'ERRO 42501', 'usage_view de A não vê o mês de B');
select is(left(pg_temp.code(c), 5), '42501', 'authenticated não grava em ai_usage: ' || label)
  from (values
    ('update', $$ update public.ai_usage set cost_micros = 0 $$),
    ('delete', $$ delete from public.ai_usage $$)
  ) as v(label, c);
select pg_temp.act_as('01');
select is(pg_temp.val($$ select included_used_micros::text from public.ai_budget_status(pg_temp.org('a')) $$),
  '950000', 'o administrador vê o mês');
select pg_temp.act_as('02');
select is(pg_temp.val($$ select count(*)::text from public.ai_usage $$), '0',
  'quem só tem agents_view não lê o uso');
select is(left(pg_temp.val($$ select allowance_usd_cents::text from public.ai_budget_status(pg_temp.org('a')) $$), 10),
  'ERRO 42501', 'nem o mês em valores');
select pg_temp.act_as('04');
select is(pg_temp.val($$ select count(*)::text from public.ai_usage where organization_id = pg_temp.org('a') $$),
  '0', 'o administrador de B não lê o uso de A');
select is(left(pg_temp.val($$ select allowance_usd_cents::text from public.ai_budget_status(pg_temp.org('a')) $$), 10),
  'ERRO 42501', 'B não vê o mês de A nem passando o p_org de A');
select is(pg_temp.val($$ select included_used_micros::text from public.ai_budget_status(pg_temp.org('b')) $$),
  '7', 'B vê o próprio mês, sem nada de A');
select pg_temp.act_as('06', 'aal2');
select is(pg_temp.val($$ select concat_ws('|', allowance_usd_cents, included_used_micros)
    from public.platform_ai_usage(pg_temp.org('a')) $$), '100|950000',
  'a plataforma vê o mês da clínica');

select * from finish();
rollback;
