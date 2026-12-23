-- Tarefa 1.10d, na regra da 1.33 parte 2 (sem preço por profissional): public.service_professionals
-- diz só quem faz o serviço; preço mandado ao save_service é ignorado; a venda de pacote não prende
-- ninguém; professional_not_in_service continua; a permissão sales.change_professional saiu e
-- public.change_sale_professional recusa com sale_not_bound. A redistribuição do que falta pagar e
-- o histórico só de acréscimo (public.sale_adjustments) passam a ser provados pelo adjust_sale.
-- Inclui isolamento A x B. A regra nova em si também está no 395.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(74);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;

-- 1.27: este teste não é sobre o motivo. Quem muda para Falta ou Desmarcado sem um recebe "Outro";
-- a regra do motivo é coberta pelo 350.
create function pg_temp.fill_reason() returns trigger
language plpgsql security definer as $fill$
begin
  if new.status in ('cancelled', 'no_show') and new.status_reason_id is null then
    if tg_op = 'INSERT' or new.status is distinct from old.status then
      select r.id into new.status_reason_id from public.appointment_status_reasons r
       where r.organization_id = new.organization_id and r.label = 'Outro';
    end if;
  end if;
  return new;
end
$fill$;
create trigger appointments_q_test_reason before insert or update on public.appointments
  for each row execute function pg_temp.fill_reason();

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal (Lisboa), B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a3700000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-370-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b3700000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-370-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-370-%';

insert into auth.users (id, email)
select ('37000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste370.local'
  from unnest(array['01','02','03','05','07']) as n;

-- 01 admin A (administrativo); 02 Ana, 03 Rui, 05 Bia: profissionais de A; 07 admin de B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('37000000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3700000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'Administrador(a)'),
    ('a3700000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'Profissional'),
    ('a3700000-0000-4000-8000-00000000000a'::uuid, '03', 'health_professional', 'Profissional'),
    ('a3700000-0000-4000-8000-00000000000a'::uuid, '05', 'health_professional', 'Profissional'),
    ('b3700000-0000-4000-8000-00000000000b'::uuid, '07', 'health_professional', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

insert into public.patients (id, organization_id, full_name) values
  ('f3700000-0000-4000-8000-0000000000a1', 'a3700000-0000-4000-8000-00000000000a', 'Ana Alves'),
  ('f3700000-0000-4000-8000-0000000000b1', 'b3700000-0000-4000-8000-00000000000b', 'Paciente de B');

-- a1 Fisio: avulso e pacote (60 €), com Ana e Rui na lista. a2 Pilates: pacote (60 €), com lista de
-- quem faz. a3 Massagem: avulso, sem lista. b1 de B.
insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents) values
  ('e3700000-0000-4000-8000-0000000000a1', 'a3700000-0000-4000-8000-00000000000a', 'Fisio', 30, true, true, false, 6000),
  ('e3700000-0000-4000-8000-0000000000a2', 'a3700000-0000-4000-8000-00000000000a', 'Pilates', 30, false, true, false, 6000),
  ('e3700000-0000-4000-8000-0000000000a3', 'a3700000-0000-4000-8000-00000000000a', 'Massagem', 30, true, false, false, 5000),
  ('e3700000-0000-4000-8000-0000000000b1', 'b3700000-0000-4000-8000-00000000000b', 'Serviço de B', 30, true, true, false, 4000);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '37000000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
grant execute on function pg_temp.act_as(text) to authenticated;

create function pg_temp.org(p text) returns uuid language sql immutable as $$
  select (p || '3700000-0000-4000-8000-00000000000' || p)::uuid
$$;
grant execute on function pg_temp.org(text) to authenticated;

create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('37000000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.u(text) to authenticated;

create function pg_temp.svc(p text) returns uuid language sql immutable as $$
  select ('e3700000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.svc(text) to authenticated;

create function pg_temp.appt(p text) returns uuid language sql immutable as $$
  select ('aa370000-0000-4000-8000-0000000000' || p)::uuid
$$;
grant execute on function pg_temp.appt(text) to authenticated;

create function pg_temp.pack(p_service text, p_sessions int) returns uuid
language sql stable security definer as $$
  select p.id from public.service_packs p
   where p.service_id = pg_temp.svc(p_service) and p.sessions = p_sessions
$$;
grant execute on function pg_temp.pack(text, int) to authenticated;

create function pg_temp.fisio_json() returns jsonb language sql immutable as $$
  select jsonb_build_object('id', 'e3700000-0000-4000-8000-0000000000a1', 'name', 'Fisio',
    'duration_min', 30, 'sells_single', true, 'sells_package', true, 'sells_plan', false,
    'single_price_cents', 6000)
$$;
grant execute on function pg_temp.fisio_json() to authenticated;

-- O que uma tela antiga mandaria: preços por profissional (1.33: ignorados). Ana pack de 5 = 300 €
-- (ou p_ana_pack); Rui avulso 120 € e pack de 5 = 500 €.
create function pg_temp.fisio_profs(p_ana_pack bigint default 30000) returns jsonb
language sql immutable as $$
  select jsonb_build_array(
    jsonb_build_object('user_id', '37000000-0000-4000-8000-000000000002', 'single_price_cents', null,
      'packs', jsonb_build_array(jsonb_build_object('sessions', 5, 'total_cents', p_ana_pack))),
    jsonb_build_object('user_id', '37000000-0000-4000-8000-000000000003', 'single_price_cents', 12000,
      'packs', jsonb_build_array(jsonb_build_object('sessions', 5, 'total_cents', 50000))))
$$;
grant execute on function pg_temp.fisio_profs(bigint) to authenticated;

-- Venda de pacote do Fisio (5 sessões); p_extra troca ou acrescenta. Padrão: Rui, valor do pack do
-- serviço (300 €), 2 parcelas de 150 €.
create function pg_temp.sale_json(p_req text, p_extra jsonb default '{}')
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'client_request_id', ('ce370000-0000-4000-8000-0000000000' || p_req)::uuid,
    'patient_id', 'f3700000-0000-4000-8000-0000000000a1',
    'service_id', 'e3700000-0000-4000-8000-0000000000a1',
    'kind', 'package', 'quantity', 5,
    'full_price_cents', 30000, 'discount_cents', 0, 'total_cents', 30000,
    'unit_price_cents', 6000, 'payment_mode', 'installments',
    'service_pack_id', pg_temp.pack('a1', 5),
    'professional_user_id', '37000000-0000-4000-8000-000000000003') || p_extra
$$;
grant execute on function pg_temp.sale_json(text, jsonb) to authenticated;

create function pg_temp.reg(p_req text, p_extra jsonb default '{}', p_inst jsonb default null)
returns uuid language sql as $$
  select public.register_sale(pg_temp.org('a'), pg_temp.sale_json(p_req, p_extra),
    coalesce(p_inst, '[{"amount_cents":15000,"due_date":"2027-01-04"},{"amount_cents":15000,"due_date":"2027-02-04"}]'::jsonb),
    '[]'::jsonb)
$$;
grant execute on function pg_temp.reg(text, jsonb, jsonb) to authenticated;

-- INSERT de um atendimento de A (p_when: instante; padrão no futuro).
create function pg_temp.mk(p_id text, p_prof text, p_service text default 'a1',
    p_kind text default 'courtesy', p_sale uuid default null,
    p_when timestamptz default null, p_status text default 'scheduled')
returns void language sql as $$
  insert into public.appointments (id, organization_id, patient_id, service_id,
      professional_user_id, starts_at, duration_min, charge_kind, sale_id, status)
  values (pg_temp.appt(p_id), pg_temp.org('a'), 'f3700000-0000-4000-8000-0000000000a1',
      pg_temp.svc(p_service), pg_temp.u(p_prof),
      coalesce(p_when, '2027-03-01 09:00+00'::timestamptz + (p_id::int * interval '1 hour')),
      30, p_kind, p_sale, p_status)
$$;
grant execute on function pg_temp.mk(text, text, text, text, uuid, timestamptz, text) to authenticated;

-- Lançamentos da venda, na ordem do vencimento ("valor,situação;..."), lidos como postgres.
create function pg_temp.entries(p_sale uuid) returns text language sql security definer as $$
  select coalesce(string_agg(e.amount_cents || ',' || e.status, ';' order by e.due_date, e.id), '')
    from public.finance_entries e where e.sale_id = p_sale
$$;
grant execute on function pg_temp.entries(uuid) to authenticated;

create function pg_temp.sale_at(p_sale uuid) returns timestamptz language sql security definer as $$
  select s.updated_at from public.sales s where s.id = p_sale
$$;
grant execute on function pg_temp.sale_at(uuid) to authenticated;

create temp table keep (k text primary key, v uuid);
grant all on keep to authenticated;
create function pg_temp.k(p text) returns uuid language sql stable as $$
  select v from keep where k = p
$$;
grant execute on function pg_temp.k(text) to authenticated;

-- ===========================================================================
-- Estrutura, catálogo e privilégios
-- ===========================================================================
select has_table('public', 'service_professionals', 'existe a tabela de quem faz cada serviço');
select has_table('public', 'service_pack_prices', 'existe a tabela do preço do pack por profissional');
select has_table('public', 'sale_adjustments', 'existe o histórico de ajustes da venda');
select has_column('public', 'sales', 'professional_user_id', 'a venda guarda o profissional');
select is(
  (select count(*)::int from public.permission_catalog c where c.key = 'sales.change_professional'),
  0, 'a permissão "Trocar o profissional de um pacote" saiu do catálogo (1.33)');
select ok(
  not has_table_privilege('anon', 'public.sale_adjustments', 'SELECT')
  -- 1.32-J3: a sessão lê pela public.sale_adjustment_list (valores só com sales.finance_view).
  and not has_table_privilege('authenticated', 'public.sale_adjustments', 'SELECT')
  and not has_table_privilege('authenticated', 'public.sale_adjustments', 'INSERT')
  and not has_table_privilege('authenticated', 'public.sale_adjustments', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.sale_adjustments', 'DELETE'),
  'ajuste da venda: a sessão não lê nem grava a tabela; grava só a função');

-- ===========================================================================
-- Serviço: quem faz e quanto custa
-- ===========================================================================
select pg_temp.act_as('01');
set local role authenticated;

select lives_ok(
  $$ select public.save_service(pg_temp.org('a'), pg_temp.fisio_json(), '[]', '[]',
       '[{"sessions":5,"total_cents":30000,"sort":0}]', pg_temp.fisio_profs(),
       p_expected_updated_at => (select updated_at from public.services where id = pg_temp.svc('a1'))) $$,
  'save_service grava os packs e quem faz o serviço');
reset role;
select is(
  (select string_agg(sp.user_id::text || ':' || coalesce(sp.single_price_cents::text, '-'), ',' order by sp.user_id)
     from public.service_professionals sp where sp.service_id = pg_temp.svc('a1')),
  pg_temp.u('02')::text || ':-,' || pg_temp.u('03')::text || ':-',
  'Ana e Rui na lista, sem preço avulso próprio (o mandado é ignorado)');
set local role authenticated;
select is(
  (select count(*)::int from public.service_pack_prices pp where pp.pack_id = pg_temp.pack('a1', 5)),
  0, 'o valor de pack por profissional mandado não é gravado');
select ok(not app.service_priced_per_professional(pg_temp.org('a'), pg_temp.svc('a1')),
  'nenhum serviço tem preço por profissional');
select throws_like(
  $$ select public.save_service(pg_temp.org('a'), pg_temp.fisio_json(), '[]', '[]', null,
       '[{"user_id":"37000000-0000-4000-8000-000000000001","single_price_cents":null,"packs":[]}]',
       p_expected_updated_at => (select updated_at from public.services where id = pg_temp.svc('a1'))) $$,
  '%not_a_professional%', 'quem não é profissional de saúde não entra na lista');
select throws_like(
  $$ insert into public.service_pack_prices (organization_id, pack_id, user_id, total_cents)
     values (pg_temp.org('a'), pg_temp.pack('a1', 5), pg_temp.u('05'), 20000) $$,
  '%professional_not_in_service%', 'preço de pack para quem não faz o serviço é recusado');
select lives_ok(
  $$ select public.save_service(pg_temp.org('a'), pg_temp.fisio_json(), '[]', '[]', null, null,
       p_expected_updated_at => (select updated_at from public.services where id = pg_temp.svc('a1'))) $$,
  'save_service sem profissionais (nulo) não mexe na lista');
select is(
  (select count(*)::int from public.service_professionals sp where sp.service_id = pg_temp.svc('a1')),
  2, 'a lista continua com os dois');

-- Pilates: Ana e Rui fazem, sem preço próprio.
reset role;
insert into public.service_packs (organization_id, service_id, sessions, total_cents)
values (pg_temp.org('a'), pg_temp.svc('a2'), 5, 25000);
insert into public.service_professionals (organization_id, service_id, user_id) values
  (pg_temp.org('a'), pg_temp.svc('a2'), pg_temp.u('02')),
  (pg_temp.org('a'), pg_temp.svc('a2'), pg_temp.u('03'));
select pg_temp.act_as('01');
set local role authenticated;
select ok(not app.service_priced_per_professional(pg_temp.org('a'), pg_temp.svc('a2')),
  'Pilates tem lista, preço do serviço para todos');

-- Quem não edita serviços não mexe na lista.
reset role;
select pg_temp.act_as('02');
set local role authenticated;
select throws_ok(
  $$ insert into public.service_professionals (organization_id, service_id, user_id)
     values (pg_temp.org('a'), pg_temp.svc('a3'), pg_temp.u('02')) $$,
  '42501', null, 'profissional sem services_edit não marca quem faz o serviço');
select is(
  (select count(*)::int from public.service_professionals sp where sp.service_id = pg_temp.svc('a1')),
  2, 'membro da clínica lê a lista');

-- ===========================================================================
-- Agenda: só quem faz o serviço
-- ===========================================================================
reset role;
select pg_temp.act_as('01');
set local role authenticated;
select throws_like($$ select pg_temp.mk('01', '05') $$,
  '%professional_not_in_service%', 'profissional fora da lista não agenda o serviço');
select lives_ok($$ select pg_temp.mk('02', '02') $$, 'profissional da lista agenda');
select lives_ok($$ select pg_temp.mk('03', '05', 'a3') $$, 'serviço sem lista aceita qualquer profissional');
select throws_like(
  $$ update public.appointments set professional_user_id = pg_temp.u('05') where id = pg_temp.appt('02') $$,
  '%professional_not_in_service%', 'trocar para profissional fora da lista é recusado');
select throws_like(
  $$ update public.appointments set service_id = pg_temp.svc('a1') where id = pg_temp.appt('03') $$,
  '%professional_not_in_service%', 'trocar o serviço para um que o profissional não faz é recusado');

-- ===========================================================================
-- Venda de pacote: não prende ninguém
-- ===========================================================================
select lives_ok(
  $$ select pg_temp.reg('01', '{"professional_user_id": null}') $$,
  'pacote sem profissional passa, com o valor do pack do serviço');
select throws_like(
  $$ select pg_temp.reg('02', '{"full_price_cents": 50000, "total_cents": 50000, "unit_price_cents": 10000}',
       '[{"amount_cents":50000,"due_date":"2027-01-04"}]') $$,
  '%pack_price_mismatch%', 'o antigo preço próprio do Rui (500 €) não vale: só o do pack do serviço');
select throws_like(
  $$ select pg_temp.reg('03', '{"professional_user_id": "37000000-0000-4000-8000-000000000005"}') $$,
  '%professional_not_in_service%', 'venda com profissional que não faz o serviço é recusada');
select lives_ok(
  $$ insert into keep select 'v1', pg_temp.reg('04') $$,
  'venda do pack de 5 (300 €) com o Rui é gravada');
select is((select s.professional_user_id from public.sales s where s.id = pg_temp.k('v1')),
  null, 'a venda não fica presa ao Rui');

select is(
  (select c.professional_user_id from public.charge_options(pg_temp.org('a'),
     'f3700000-0000-4000-8000-0000000000a1', pg_temp.svc('a1'), '2027-03-01') c
    where c.sale_id = pg_temp.k('v1')),
  null, 'o Agendar não prende o pacote a ninguém');
select lives_ok($$ select pg_temp.mk('04', '02', 'a1', 'package', pg_temp.k('v1')) $$,
  'sessão do pacote com a Ana');
select lives_ok($$ select pg_temp.mk('05', '03', 'a1', 'package', pg_temp.k('v1')) $$,
  'sessão do mesmo pacote com o Rui');
select lives_ok(
  $$ update public.appointments set professional_user_id = pg_temp.u('02') where id = pg_temp.appt('05') $$,
  'remarcar a sessão do pacote para outro da lista é aceito');
select throws_like(
  $$ update public.appointments set professional_user_id = pg_temp.u('05') where id = pg_temp.appt('05') $$,
  '%professional_not_in_service%', 'mas não para quem não faz o serviço');
select throws_like(
  $$ update public.sales set professional_user_id = pg_temp.u('02') where id = pg_temp.k('v1') $$,
  '%sale_amount_locked%', 'o profissional da venda não muda por update direto');

-- Pilates: a venda também não prende.
select lives_ok(
  $$ insert into keep select 'vp', public.register_sale(pg_temp.org('a'), jsonb_build_object(
       'client_request_id', 'ce370000-0000-4000-8000-0000000000f1',
       'patient_id', 'f3700000-0000-4000-8000-0000000000a1', 'service_id', pg_temp.svc('a2'),
       'kind', 'package', 'quantity', 5, 'full_price_cents', 25000, 'discount_cents', 0,
       'total_cents', 25000, 'unit_price_cents', 5000, 'payment_mode', 'per_session',
       'service_pack_id', pg_temp.pack('a2', 5),
       'professional_user_id', pg_temp.u('03')), '[]', '[]') $$,
  'venda de pacote do Pilates é gravada');
select is((select s.professional_user_id from public.sales s where s.id = pg_temp.k('vp')),
  null, 'preço igual para todos: a venda não guarda profissional');
select lives_ok($$ select pg_temp.mk('06', '02', 'a2', 'package', pg_temp.k('vp')) $$,
  'sessão do Pilates com a Ana');
select lives_ok($$ select pg_temp.mk('07', '03', 'a2', 'package', pg_temp.k('vp')) $$,
  'outra sessão do mesmo pacote com o Rui');

-- ===========================================================================
-- Troca do profissional: não existe mais (nenhuma venda é presa)
-- ===========================================================================
select throws_like(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('v1'), pg_temp.u('02'),
       null, 'Férias do Rui', pg_temp.sale_at(pg_temp.k('v1'))) $$,
  '%sale_not_bound%', 'nem o Administrador troca: sale_not_bound');

-- ===========================================================================
-- Ajuste da venda (adjust_sale): redistribuição do que falta pagar e histórico
-- ===========================================================================
select throws_like(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('v1'), 40000, null, '   ',
       pg_temp.sale_at(pg_temp.k('v1'))) $$,
  '%reason_required%', 'ajuste sem justificativa é recusado');
select throws_like(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('v1'), 40000, null, 'Valor combinado',
       '2000-01-01 00:00+00') $$,
  '%sale_changed%', 'ajuste com a venda já mudada por outra pessoa é recusado');

-- Uma parcela paga (150 €): novo total abaixo disso é recusado.
reset role;
update public.finance_entries e set status = 'paid', paid_at = now(), paid_method = 'cash'
 where e.id = (select e2.id from public.finance_entries e2 where e2.sale_id = pg_temp.k('v1')
                order by e2.due_date limit 1);
select pg_temp.act_as('01');
set local role authenticated;
select throws_like(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('v1'), 10000, null, 'Valor combinado',
       pg_temp.sale_at(pg_temp.k('v1'))) $$,
  '%total_below_received%', 'novo total abaixo do já recebido é recusado');
select lives_ok(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('v1'), 40000, null, 'Valor combinado',
       pg_temp.sale_at(pg_temp.k('v1'))) $$,
  'Administrador ajusta o total para 400 € com justificativa');
-- Valores pela função (a sessão não lê as colunas de valor da tabela, 1.32-J3).
select is((select a.total_cents from public.sale_amounts(pg_temp.org('a'), pg_temp.k('v1')) a),
  40000::bigint, 'o total da venda passa a 400 €');
select is(pg_temp.entries(pg_temp.k('v1')), '15000,paid;25000,pending',
  'o pago fica; o pendente leva a diferença (150 → 250)');
-- Lida como dono: a origem não sai pela função da tela.
reset role;
select is(
  (select a.kind || ':' || (a.before ->> 'total_cents') || '>' || (a.after ->> 'total_cents')
          || ':' || a.reason || ':' || a.actor_user_id::text || ':' || a.origin
     from public.sale_adjustments a where a.sale_id = pg_temp.k('v1')),
  'price:30000>40000:Valor combinado:' || pg_temp.u('01') || ':ui',
  'o ajuste guarda antes, depois, justificativa, o autor real e a origem');
set local role authenticated;
select throws_ok(
  $$ insert into public.sale_adjustments (organization_id, sale_id, kind, before, after, reason, actor_user_id)
     values (pg_temp.org('a'), pg_temp.k('v1'), 'price', '{}', '{}', 'forjado', pg_temp.u('02')) $$,
  '42501', null, 'a sessão não grava ajuste com autor inventado');
select throws_ok(
  $$ update public.sale_adjustments set reason = 'outro' where sale_id = pg_temp.k('v1') $$,
  '42501', null, 'a sessão não altera ajuste');
select throws_ok(
  $$ delete from public.sale_adjustments where sale_id = pg_temp.k('v1') $$,
  '42501', null, 'a sessão não apaga ajuste');
reset role;
select throws_like(
  $$ update public.sale_adjustments set reason = 'outro' where sale_id = pg_temp.k('v1') $$,
  '%append_only%', 'nem o dono do banco altera ajuste (só acréscimo)');

-- Redistribuição: 3 parcelas pendentes de 100 €, total +60 € = 120 € cada.
select pg_temp.act_as('01');
set local role authenticated;
select lives_ok(
  $$ insert into keep select 'v2', pg_temp.reg('05', '{}',
       '[{"amount_cents":10000,"due_date":"2027-01-04"},{"amount_cents":10000,"due_date":"2027-02-04"},{"amount_cents":10000,"due_date":"2027-03-04"}]') $$,
  'venda de 300 € em 3 parcelas');
select lives_ok(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('v2'), 36000, null, 'Valor corrigido',
       pg_temp.sale_at(pg_temp.k('v2'))) $$,
  'ajuste do total para 360 €');
select is(pg_temp.entries(pg_temp.k('v2')), '12000,pending;12000,pending;12000,pending',
  'as 3 parcelas pendentes passam a 120 €');
select lives_ok(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('v2'), 36001, null, 'Arredondamento',
       pg_temp.sale_at(pg_temp.k('v2'))) $$,
  'mais 1 centavo');
select is(pg_temp.entries(pg_temp.k('v2')), '12000,pending;12000,pending;12001,pending',
  'a última parcela leva o resto do arredondamento');

-- Sem pendente: a diferença vira um lançamento novo, vencendo hoje.
select lives_ok(
  $$ insert into keep select 'v3', pg_temp.reg('06',
       '{"payment_mode":"upfront","payment_method":"cash","first_paid":true}',
       '[{"amount_cents":30000,"due_date":"2027-01-04"}]') $$,
  'venda de 300 € paga à vista');
select lives_ok(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('v3'), 50000, null, 'Valor corrigido',
       pg_temp.sale_at(pg_temp.k('v3'))) $$,
  'ajuste do total para 500 €');
select is(
  (select string_agg(e.amount_cents || ',' || e.status || ',' || (e.due_date = (now() at time zone 'Europe/Lisbon')::date), ';' order by e.amount_cents desc)
     from public.finance_entries e where e.sale_id = pg_temp.k('v3')),
  '30000,paid,false;20000,pending,true', 'a diferença de 200 € vira um pendente novo, vencendo hoje');

-- Venda por atendimento: muda o valor de cada sessão ainda não cobrada.
select lives_ok(
  $$ insert into keep select 'v4', pg_temp.reg('07', '{"payment_mode":"per_session"}', '[]') $$,
  'venda por atendimento (60 € a sessão)');
select pg_temp.mk('10', '03', 'a1', 'package', pg_temp.k('v4'));
select lives_ok(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('v4'), 50000, null, 'Valor corrigido',
       pg_temp.sale_at(pg_temp.k('v4'))) $$,
  'ajuste do total para 500 €');
select is(
  (select a.unit_price_cents || ':' || pg_temp.entries(pg_temp.k('v4'))
     from public.sale_amounts(pg_temp.org('a'), pg_temp.k('v4')) a),
  '10000:10000,pending', 'cada sessão passa a 100 €, inclusive o pendente já lançado');

-- Valor por sessão que zeraria: recusado; o resto da divisão fica no total (1.33: não é cortado).
select throws_like(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('v4'), 4, null, 'Valor pequeno demais',
       pg_temp.sale_at(pg_temp.k('v4'))) $$,
  '%pending_too_small%', 'total que zeraria o valor de cada sessão é recusado');
select lives_ok(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('v4'), 50004, null, 'Arredondamento por sessão',
       pg_temp.sale_at(pg_temp.k('v4'))) $$,
  'total que não divide exato pelas sessões');
select is(
  (select a.total_cents || ':' || a.unit_price_cents
     from public.sale_amounts(pg_temp.org('a'), pg_temp.k('v4')) a),
  '50004:10000', 'o total fica exato (500,04); a sobra vai para a última sessão, não some');

-- Venda cancelada e versão não informada.
reset role;
update public.sales set cancelled_at = now(), cancel_reason = 'teste' where id = pg_temp.k('v3');
select pg_temp.act_as('01');
set local role authenticated;
select throws_like(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('v3'), 40000, null, 'Depois de cancelada',
       pg_temp.sale_at(pg_temp.k('v3'))) $$,
  '%sale_cancelled%', 'venda cancelada não se ajusta');
select throws_like(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('v2'), 40000, null, 'Sem versão vista', null) $$,
  '%sale_changed%', 'ajuste sem a versão vista é recusado');

-- ===========================================================================
-- Profissional que saiu da clínica
-- ===========================================================================
-- Rui sai da clínica: o serviço continua editável com ele na lista.
reset role;
update public.memberships set status = 'inactive'
 where user_id = pg_temp.u('03') and organization_id = pg_temp.org('a');
select pg_temp.act_as('01');
set local role authenticated;
select lives_ok(
  $$ select public.save_service(pg_temp.org('a'), pg_temp.fisio_json(), '[]', '[]', null,
       pg_temp.fisio_profs(),
       p_expected_updated_at => (select updated_at from public.services where id = pg_temp.svc('a1'))) $$,
  'serviço com profissional que saiu da clínica continua editável');
select throws_like(
  $$ insert into public.service_professionals (organization_id, service_id, user_id)
     values (pg_temp.org('a'), pg_temp.svc('a3'), pg_temp.u('03')) $$,
  '%not_a_professional%', 'quem saiu da clínica não entra na lista de outro serviço');

-- ===========================================================================
-- Isolamento
-- ===========================================================================
reset role;
select pg_temp.act_as('07');
set local role authenticated;
select is(
  (select count(*)::int from public.service_professionals where organization_id = pg_temp.org('a'))
  + (select count(*)::int from public.service_pack_prices where organization_id = pg_temp.org('a')),
  0, 'clínica B não lê lista nem preços de A');
select throws_like(
  $$ select * from public.sale_adjustment_list(pg_temp.org('a'), pg_temp.k('v1')) $$,
  '%forbidden%', 'clínica B não lê os ajustes de A');
select throws_like(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('v2'), pg_temp.u('07'),
       null, 'Invasão', pg_temp.sale_at(pg_temp.k('v2'))) $$,
  '%forbidden%', 'clínica B não troca o profissional de venda de A');
select throws_ok(
  $$ select public.change_sale_professional(pg_temp.org('b'), pg_temp.k('v2'), pg_temp.u('07'),
       null, 'Invasão', pg_temp.sale_at(pg_temp.k('v2'))) $$,
  null, null, 'nem passando a própria clínica');
select throws_like(
  $$ select public.adjust_sale(pg_temp.org('a'), pg_temp.k('v2'), 40000, null, 'Invasão',
       pg_temp.sale_at(pg_temp.k('v2'))) $$,
  '%forbidden%', 'clínica B não ajusta venda de A');
select throws_like(
  $$ select public.adjust_sale(pg_temp.org('b'), pg_temp.k('v2'), 40000, null, 'Invasão',
       pg_temp.sale_at(pg_temp.k('v2'))) $$,
  '%sale_not_found%', 'nem ajusta passando a própria clínica');
select throws_ok(
  $$ insert into public.service_professionals (organization_id, service_id, user_id)
     values (pg_temp.org('b'), pg_temp.svc('a1'), pg_temp.u('07')) $$,
  '23503', null, 'clínica B não liga profissional a serviço de A');

select * from finish();
rollback;
