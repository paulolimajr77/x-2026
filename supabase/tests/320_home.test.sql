-- Início (tarefa 1.22): public.home_overview, skip_import_step e hide_setup_guide.
-- Cobre: o Profissional (sem finance.view e sem profile_edit) não recebe pending, finance nem
-- setup; 'team' pedido por quem só tem alcance 'own' cai para os seus e não traz nome alheio;
-- aniversariante inativo não aparece; pular importação sem permissão é recusado; isolamento
-- entre duas clínicas (inclusive p_org da outra); e os privilégios das três funções.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(44);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres)
-- ---------------------------------------------------------------------------
-- O fuso é escolhido para o dia da clínica ser SEMPRE diferente do dia UTC na hora em que o
-- teste roda (mesma ideia do 400).
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users)
select v.id, v.name, v.slug, 'PT', 'EUR', 'pt-PT',
       case when extract(hour from (now() at time zone 'UTC')) >= 12
            then 'Etc/GMT-12' else 'Etc/GMT+12' end,
       20
  from (values
    ('a3200000-0000-4000-8000-00000000000a'::uuid, 'Clínica A', 'teste-320-a'),
    ('b3200000-0000-4000-8000-00000000000b'::uuid, 'Clínica B', 'teste-320-b')
  ) as v(id, name, slug);

select app.seed_default_roles('a3200000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b3200000-0000-4000-8000-00000000000b');

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '32000000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a3200000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b3200000-0000-4000-8000-00000000000b'::uuid
$$;
create function pg_temp.uid(p text) returns uuid language sql immutable as $$
  select ('32000000-0000-4000-8000-00000000000' || p)::uuid
$$;
create function pg_temp.pid(p text) returns uuid language sql immutable as $$
  select ('f3200000-0000-4000-8000-0000000000' || p)::uuid
$$;
create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone o.timezone)::date from public.organizations o where o.id = pg_temp.a()
$$;
create function pg_temp.at_day(p_days int, p_time time) returns timestamptz language sql stable as $$
  select ((pg_temp.today() + p_days) + p_time) at time zone o.timezone
    from public.organizations o where o.id = pg_temp.a()
$$;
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
-- Um valor de dentro do JSON do Início (texto, para a asserção mostrar o caminho).
create function pg_temp.js(p_org uuid, p_scope text, p_path text) returns text language sql as $$
  select pg_temp.val(format('select (public.home_overview(%L, %L) #>> %L)', p_org, p_scope, p_path))
$$;
grant execute on function pg_temp.act_as(text), pg_temp.a(), pg_temp.b(), pg_temp.uid(text),
  pg_temp.pid(text), pg_temp.today(), pg_temp.at_day(int, time), pg_temp.val(text),
  pg_temp.js(uuid, text, text) to authenticated;

insert into auth.users (id, email)
select pg_temp.uid(n), 'u' || n || '@teste320.local'
  from unnest(array['1', '2', '3', '4']) as n;

-- 1 admin A · 2 e 3 profissionais A ("só os meus") · 4 admin B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, pg_temp.uid(v.n), v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    (pg_temp.a(), '1', 'administrative', 'Administrador(a)'),
    (pg_temp.a(), '2', 'health_professional', 'Profissional'),
    (pg_temp.a(), '3', 'health_professional', 'Profissional'),
    (pg_temp.b(), '4', 'administrative', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

-- a1 e a3 são pacientes do profissional 2; a2 do 3; b1 da outra clínica. Ana e Bruno fazem
-- aniversário no mês do teste (Bruno é do profissional 3: prova o alcance "só os meus").
insert into public.patients (id, organization_id, full_name, birth_date, status)
select pg_temp.pid(v.p), v.org, v.name, v.birth, v.status
  from (values
    ('01', pg_temp.a(), 'Ana Dois', (date_trunc('month', pg_temp.today()::timestamp) + interval '4 days')::date, 'active'),
    ('02', pg_temp.a(), 'Bruno Três', (date_trunc('month', pg_temp.today()::timestamp) + interval '4 days')::date, 'active'),
    ('03', pg_temp.a(), 'Carla Inativa', (date_trunc('month', pg_temp.today()::timestamp) + interval '4 days')::date, 'inactive'),
    ('b1', pg_temp.b(), 'Bia Outra', (date_trunc('month', pg_temp.today()::timestamp) + interval '4 days')::date, 'active')
  ) as v(p, org, name, birth, status);

insert into public.services
  (id, organization_id, name, duration_min, sells_single, sells_package, sells_plan, single_price_cents)
values
  ('e3200000-0000-4000-8000-0000000000a1', pg_temp.a(), 'Fisioterapia', 30, true, false, false, 5000),
  -- "Cobrança a definir" só existe em serviço sem venda avulsa (regra 1.36).
  ('e3200000-0000-4000-8000-0000000000a2', pg_temp.a(), 'Pilates em pacote', 30, false, true, false, null),
  ('e3200000-0000-4000-8000-0000000000b1', pg_temp.b(), 'Serviço B', 30, true, false, false, 5000);

-- Hoje no profissional 2: 09:00 (realizado) e 14:00 (cobrança a definir, realizado).
-- No 3: 10:00 (realizado). Ontem: um Agendado já terminado (sem registro) do profissional 2.
insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, status)
values
  (pg_temp.a(), pg_temp.pid('01'), 'e3200000-0000-4000-8000-0000000000a1', pg_temp.uid('2'),
   pg_temp.at_day(0, time '09:00'), 30, 'courtesy', 'done'),
  (pg_temp.a(), pg_temp.pid('01'), 'e3200000-0000-4000-8000-0000000000a2', pg_temp.uid('2'),
   pg_temp.at_day(0, time '14:00'), 30, 'pending', 'done'),
  (pg_temp.a(), pg_temp.pid('02'), 'e3200000-0000-4000-8000-0000000000a1', pg_temp.uid('3'),
   pg_temp.at_day(0, time '10:00'), 30, 'courtesy', 'done'),
  (pg_temp.a(), pg_temp.pid('01'), 'e3200000-0000-4000-8000-0000000000a1', pg_temp.uid('2'),
   pg_temp.at_day(-1, time '12:00'), 30, 'courtesy', 'scheduled');

insert into public.finance_categories (organization_id, kind, name) values
  (pg_temp.a(), 'income', 'Receitas de teste'),
  (pg_temp.a(), 'expense', 'Despesas de teste');

-- Vencida: dia anterior ao mês (sempre vencida e fora do mês). Hoje: uma pendente e uma paga.
-- Uma despesa paga hoje (saída).
insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date,
    status, paid_at, category_id)
select v.org, v.kind, v.d, v.cents, v.due, v.status,
       case when v.status = 'paid' then now() end,
       (select c.id from public.finance_categories c
         where c.organization_id = v.org and c.kind = v.kind order by c.id limit 1)
  from (values
    (pg_temp.a(), 'income', 'vencida do mês passado', 1000,
     (date_trunc('month', pg_temp.today()::timestamp)::date - 1), 'pending'),
    (pg_temp.a(), 'income', 'receita de hoje', 2000, pg_temp.today(), 'pending'),
    (pg_temp.a(), 'income', 'receita recebida hoje', 700, pg_temp.today(), 'paid'),
    (pg_temp.a(), 'expense', 'despesa paga hoje', 500, pg_temp.today(), 'paid')
  ) as v(org, kind, d, cents, due, status);

set local role authenticated;

-- ===========================================================================
-- Profissional: sem financeiro e sem o guia; 'team' cai para os seus
-- ===========================================================================
select pg_temp.act_as('2');
select ok(not (public.home_overview(pg_temp.a(), 'team') ? 'pending'),
  'profissional sem finance.view não recebe pending');
select ok(not (public.home_overview(pg_temp.a(), 'team') ? 'finance'),
  'profissional sem finance.view não recebe finance');
select ok(not (public.home_overview(pg_temp.a(), 'team') ? 'setup'),
  'profissional sem profile_edit não recebe setup');
select ok(public.home_overview(pg_temp.a(), 'mine') ? 'today',
  'a lista do dia sai');
select is(pg_temp.val($$ select jsonb_array_length(public.home_overview(pg_temp.a(), 'team') -> 'today' -> 'items')::text $$),
  '2', 'team pedido por quem só tem own cai para os seus (2 de hoje)');
select ok(pg_temp.val($$ select (public.home_overview(pg_temp.a(), 'team')::text not like '%Bruno Três%')::text $$) = 'true',
  'a lista dele não traz o nome do paciente de outro profissional');
select is(pg_temp.js(pg_temp.a(), 'mine', '{today,counts,done}'), '2',
  'os contadores são só dos atendimentos dele');
select is(pg_temp.val($$ select jsonb_array_length(public.home_overview(pg_temp.a(), 'mine') -> 'birthdays')::text $$),
  '1', 'aniversários: só o paciente dele no mês (inativo fica de fora)');
select ok(pg_temp.val($$ select (public.home_overview(pg_temp.a(), 'mine')::text not like '%Carla Inativa%')::text $$) = 'true',
  'aniversariante inativo não aparece');
select ok(pg_temp.val($$ select ((public.home_overview(pg_temp.a(), 'mine') -> 'birthdays')::text like '%Ana Dois%'
                      and (public.home_overview(pg_temp.a(), 'mine') -> 'birthdays')::text not like '%Bruno Três%')::text $$) = 'true',
  'aniversários: o profissional 2 vê Ana e não vê Bruno, paciente do profissional 3 (só os meus)');
select throws_ok(
  $$ select public.skip_import_step(pg_temp.a()) $$,
  '42501', 'forbidden', 'pular importação sem profile_edit é recusado');
select lives_ok(
  $$ select public.hide_setup_guide(pg_temp.a()) $$,
  'pular o guia vale para qualquer membro');
select is(
  (select m.setup_guide_hidden::text from public.memberships m
    where m.organization_id = pg_temp.a() and m.user_id = pg_temp.uid('2')),
  'true', 'a coluna do próprio vínculo fica marcada');

-- ===========================================================================
-- Administrador de A: financeiro, pendências, guia e os dois alcances
-- ===========================================================================
select pg_temp.act_as('1');
select ok(public.home_overview(pg_temp.a(), 'team') ? 'pending',
  'administrador recebe pending');
select ok(public.home_overview(pg_temp.a(), 'team') ? 'finance',
  'administrador recebe finance');
select ok(public.home_overview(pg_temp.a(), 'team') ? 'setup',
  'administrador com profile_edit recebe setup');
select is(pg_temp.js(pg_temp.a(), 'team', '{pending,overdue,count}'), '1',
  'uma receita vencida');
select is(pg_temp.js(pg_temp.a(), 'team', '{pending,overdue,total_cents}'), '1000',
  'o total da vencida');
select is(pg_temp.js(pg_temp.a(), 'team', '{pending,due_today,count}'), '1',
  'uma receita que vence hoje');
select is(pg_temp.js(pg_temp.a(), 'team', '{pending,due_today,total_cents}'), '2000',
  'o total de hoje');
select is(pg_temp.js(pg_temp.a(), 'team', '{pending,unrecorded,count}'), '1',
  'um Agendado já terminado fica sem registro');
select is(pg_temp.js(pg_temp.a(), 'team', '{pending,unpriced,count}'), '1',
  'uma cobrança a definir');
select is(pg_temp.js(pg_temp.a(), 'team', '{finance,today,in_cents}'), '2700',
  'entradas de hoje: pendente e paga');
select is(pg_temp.js(pg_temp.a(), 'team', '{finance,today,out_cents}'), '500',
  'saídas de hoje');
select is(pg_temp.js(pg_temp.a(), 'team', '{finance,today,to_receive_cents}'), '2000',
  'a receber de hoje');
select is(pg_temp.js(pg_temp.a(), 'team', '{finance,month,in_cents}'), '2700',
  'entradas do mês (a vencida é do mês passado)');
select is(pg_temp.js(pg_temp.a(), 'team', '{setup,hidden}'), 'false',
  'o guia do administrador começa visível');
select is(pg_temp.js(pg_temp.a(), 'team', '{setup,import_done}'), 'false',
  'importação ainda não feita nem pulada');
select lives_ok(
  $$ select public.skip_import_step(pg_temp.a()) $$,
  'administrador com profile_edit pula a importação');
select is(pg_temp.js(pg_temp.a(), 'team', '{setup,import_done}'), 'true',
  'o passo da importação fica feito');
select lives_ok(
  $$ select public.hide_setup_guide(pg_temp.a()) $$,
  'administrador esconde o próprio guia');
select is(pg_temp.js(pg_temp.a(), 'team', '{setup,hidden}'), 'true',
  'o guia do administrador fica escondido');
select is(pg_temp.val($$ select jsonb_array_length(public.home_overview(pg_temp.a(), 'team') -> 'today' -> 'items')::text $$),
  '3', 'em Equipe, o administrador vê os três atendimentos do dia');
select is(pg_temp.val($$ select jsonb_array_length(public.home_overview(pg_temp.a(), 'mine') -> 'today' -> 'items')::text $$),
  '0', 'em Meus, não vê os atendimentos dos outros');
select ok(
  pg_temp.val($$ select (public.home_overview(pg_temp.a(), 'team')::text like '%Ana Dois%'
                      and public.home_overview(pg_temp.a(), 'team')::text not like '%Carla Inativa%'
                      and public.home_overview(pg_temp.a(), 'team')::text not like '%Bia Outra%')::text $$) = 'true',
  'aniversários: o ativo da clínica entra; o inativo e o da outra clínica não');
select is(pg_temp.val($$ select jsonb_array_length(public.home_overview(pg_temp.a(), 'team') -> 'birthdays')::text $$),
  '2', 'aniversários: o administrador vê os dois ativos da clínica');
select ok(pg_temp.val($$ select ((public.home_overview(pg_temp.a(), 'team') -> 'birthdays')::text like '%Ana Dois%'
                      and (public.home_overview(pg_temp.a(), 'team') -> 'birthdays')::text like '%Bruno Três%')::text $$) = 'true',
  'aniversários: o administrador vê Ana e Bruno');
select throws_ok(
  $$ select public.home_overview(pg_temp.b(), 'mine') $$,
  '42501', 'forbidden', 'administrador de A não lê o Início de B passando o p_org dela');

-- ===========================================================================
-- Administrador de B: o alcance é o da clínica pedida
-- ===========================================================================
select pg_temp.act_as('4');
select throws_ok(
  $$ select public.home_overview(pg_temp.a(), 'mine') $$,
  '42501', 'forbidden', 'administrador de B não lê o Início de A');
select ok(public.home_overview(pg_temp.b(), 'team') ? 'today',
  'na clínica dele o Início responde');

reset role;

-- ===========================================================================
-- Privilégios
-- ===========================================================================
select ok(
  has_function_privilege('authenticated', 'public.home_overview(uuid, text)', 'EXECUTE'),
  'home_overview: authenticated executa');
select ok(
  not has_function_privilege('anon', 'public.home_overview(uuid, text)', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.home_overview(uuid, text)', 'EXECUTE'),
  'home_overview: anon e service_role não executam');
select ok(
  has_function_privilege('authenticated', 'public.skip_import_step(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.skip_import_step(uuid)', 'EXECUTE'),
  'skip_import_step: só authenticated executa');
select ok(
  has_function_privilege('authenticated', 'public.hide_setup_guide(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.hide_setup_guide(uuid)', 'EXECUTE'),
  'hide_setup_guide: só authenticated executa');

select * from finish();
rollback;
