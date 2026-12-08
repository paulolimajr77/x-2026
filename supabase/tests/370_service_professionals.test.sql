-- Tarefa 1.10d: serviço por profissional (public.service_professionals e service_pack_prices,
-- save_service com p_professionals), venda presa ao profissional (sales.professional_user_id),
-- gatilhos professional_not_in_service / sale_bound_professional, troca do profissional da venda
-- (public.change_sale_professional) com redistribuição do que falta pagar e o histórico só de
-- acréscimo (public.sale_adjustments). Inclui isolamento A x B.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(84);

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
  from unnest(array['01','02','03','04','05','06','07']) as n;

-- 04 vende e edita venda, sem trocar profissional. 06 troca profissional, sem ver valores.
insert into public.roles (id, organization_id, name) values
  ('c3700000-0000-4000-8000-000000000004', 'a3700000-0000-4000-8000-00000000000a', 'Vendas'),
  ('c3700000-0000-4000-8000-000000000006', 'a3700000-0000-4000-8000-00000000000a', 'Troca');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('c3700000-0000-4000-8000-000000000004', 'a3700000-0000-4000-8000-00000000000a', 'sales.view'),
  ('c3700000-0000-4000-8000-000000000004', 'a3700000-0000-4000-8000-00000000000a', 'sales.edit'),
  ('c3700000-0000-4000-8000-000000000004', 'a3700000-0000-4000-8000-00000000000a', 'sales.finance_view'),
  ('c3700000-0000-4000-8000-000000000006', 'a3700000-0000-4000-8000-00000000000a', 'sales.view'),
  ('c3700000-0000-4000-8000-000000000006', 'a3700000-0000-4000-8000-00000000000a', 'sales.change_professional');

-- 01 admin A (administrativo); 02 Ana, 03 Rui, 05 Bia: profissionais de A; 04 Vendas; 06 Troca;
-- 07 admin de B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('37000000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3700000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'Administrador(a)'),
    ('a3700000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'Profissional'),
    ('a3700000-0000-4000-8000-00000000000a'::uuid, '03', 'health_professional', 'Profissional'),
    ('a3700000-0000-4000-8000-00000000000a'::uuid, '04', 'administrative', 'Vendas'),
    ('a3700000-0000-4000-8000-00000000000a'::uuid, '05', 'health_professional', 'Profissional'),
    ('a3700000-0000-4000-8000-00000000000a'::uuid, '06', 'administrative', 'Troca'),
    ('b3700000-0000-4000-8000-00000000000b'::uuid, '07', 'health_professional', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

insert into public.patients (id, organization_id, full_name) values
  ('f3700000-0000-4000-8000-0000000000a1', 'a3700000-0000-4000-8000-00000000000a', 'Ana Alves'),
  ('f3700000-0000-4000-8000-0000000000b1', 'b3700000-0000-4000-8000-00000000000b', 'Paciente de B');

-- a1 Fisio: avulso e pacote (60 €), com preço por profissional. a2 Pilates: pacote (60 €), com
-- lista de quem faz mas sem preço próprio. a3 Massagem: avulso, sem lista. b1 de B.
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

-- Ana: preço do serviço no avulso, pack de 5 = 300 €. Rui: avulso 120 €, pack de 5 = 500 €.
create function pg_temp.fisio_profs(p_ana_pack bigint default 30000) returns jsonb
language sql immutable as $$
  select jsonb_build_array(
    jsonb_build_object('user_id', '37000000-0000-4000-8000-000000000002', 'single_price_cents', null,
      'packs', jsonb_build_array(jsonb_build_object('sessions', 5, 'total_cents', p_ana_pack))),
    jsonb_build_object('user_id', '37000000-0000-4000-8000-000000000003', 'single_price_cents', 12000,
      'packs', jsonb_build_array(jsonb_build_object('sessions', 5, 'total_cents', 50000))))
$$;
grant execute on function pg_temp.fisio_profs(bigint) to authenticated;

-- Venda de pacote do Fisio (5 sessões); p_extra troca ou acrescenta. Padrão: Rui, pack de 500 €
-- (1.33: valor cheio = total = valor do pack, sem desconto), 2 parcelas de 250 €.
create function pg_temp.sale_json(p_req text, p_extra jsonb default '{}')
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'client_request_id', ('ce370000-0000-4000-8000-0000000000' || p_req)::uuid,
    'patient_id', 'f3700000-0000-4000-8000-0000000000a1',
    'service_id', 'e3700000-0000-4000-8000-0000000000a1',
    'kind', 'package', 'quantity', 5,
    'full_price_cents', 50000, 'discount_cents', 0, 'total_cents', 50000,
    'unit_price_cents', 10000, 'payment_mode', 'installments',
    'service_pack_id', pg_temp.pack('a1', 5),
    'professional_user_id', '37000000-0000-4000-8000-000000000003') || p_extra
$$;
grant execute on function pg_temp.sale_json(text, jsonb) to authenticated;

create function pg_temp.reg(p_req text, p_extra jsonb default '{}', p_inst jsonb default null)
returns uuid language sql as $$
  select public.register_sale(pg_temp.org('a'), pg_temp.sale_json(p_req, p_extra),
    coalesce(p_inst, '[{"amount_cents":25000,"due_date":"2027-01-04"},{"amount_cents":25000,"due_date":"2027-02-04"}]'::jsonb),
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
  (select c.depends_on from public.permission_catalog c where c.key = 'sales.change_professional'),
  '{sales.view}'::text[], 'permissão nova "Trocar o profissional de um pacote" depende de ver vendas');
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
       '[{"sessions":5,"total_cents":30000,"sort":0}]', pg_temp.fisio_profs()) $$,
  'save_service grava os packs e os profissionais com os preços');
select is(
  (select string_agg(sp.user_id::text || ':' || coalesce(sp.single_price_cents::text, '-'), ',' order by sp.user_id)
     from public.service_professionals sp where sp.service_id = pg_temp.svc('a1')),
  pg_temp.u('02')::text || ':-,' || pg_temp.u('03')::text || ':12000',
  'Ana sem preço próprio (vale o do serviço), Rui com avulso de 120 €');
select is(
  (select string_agg(pp.total_cents::text, ',' order by pp.total_cents)
     from public.service_pack_prices pp where pp.pack_id = pg_temp.pack('a1', 5)),
  '30000,50000', 'o pack de 5 custa 300 € com a Ana e 500 € com o Rui');
select ok(app.service_priced_per_professional(pg_temp.org('a'), pg_temp.svc('a1')),
  'Fisio tem preço por profissional');
-- 1.33: sem o teto "pack <= avulso x sessões" (o pack é o preço); a Ana sobe para 310 € (acima de
-- 60 € x 5) e é aceita; o preço de 300 € volta em seguida (as vendas abaixo são de 300 €).
select lives_ok(
  $$ select public.save_service(pg_temp.org('a'), pg_temp.fisio_json(), '[]', '[]', null,
       pg_temp.fisio_profs(31000)) $$,
  'preço do pack acima de avulso do profissional x sessões é aceito (sem o teto)');
select lives_ok(
  $$ select public.save_service(pg_temp.org('a'), pg_temp.fisio_json(), '[]', '[]', null,
       pg_temp.fisio_profs()) $$,
  'e o preço da Ana volta a 300 €');
select throws_like(
  $$ select public.save_service(pg_temp.org('a'), pg_temp.fisio_json(), '[]', '[]', null,
       '[{"user_id":"37000000-0000-4000-8000-000000000001","single_price_cents":null,"packs":[]}]') $$,
  '%not_a_professional%', 'quem não é profissional de saúde não entra na lista');
select throws_like(
  $$ insert into public.service_pack_prices (organization_id, pack_id, user_id, total_cents)
     values (pg_temp.org('a'), pg_temp.pack('a1', 5), pg_temp.u('05'), 20000) $$,
  '%professional_not_in_service%', 'preço de pack para quem não faz o serviço é recusado');
select lives_ok(
  $$ select public.save_service(pg_temp.org('a'), pg_temp.fisio_json(), '[]', '[]', null, null) $$,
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
  'Pilates tem lista, mas preço igual para todos');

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
-- Venda presa ao profissional
-- ===========================================================================
select throws_like(
  $$ select pg_temp.reg('01', '{"professional_user_id": null, "full_price_cents": 30000, "discount_cents": 0, "total_cents": 30000}',
       '[{"amount_cents":30000,"due_date":"2027-01-04"}]') $$,
  '%sale_professional_required%', 'pacote de serviço com preço por profissional exige o profissional');
select throws_like(
  $$ select pg_temp.reg('02', '{"full_price_cents": 30000, "discount_cents": 0, "total_cents": 30000}',
       '[{"amount_cents":30000,"due_date":"2027-01-04"}]') $$,
  '%price_mismatch%', 'venda com o preço de outro profissional é recusada');
select throws_like(
  $$ select pg_temp.reg('03', '{"professional_user_id": "37000000-0000-4000-8000-000000000005", "full_price_cents": 30000, "discount_cents": 0, "total_cents": 30000}',
       '[{"amount_cents":30000,"due_date":"2027-01-04"}]') $$,
  '%professional_not_in_service%', 'venda com profissional que não faz o serviço é recusada');
select lives_ok(
  $$ insert into keep select 'v1', pg_temp.reg('04') $$,
  'venda do pack de 5 com o Rui (500 €) é gravada');
select is((select s.professional_user_id from public.sales s where s.id = pg_temp.k('v1')),
  pg_temp.u('03'), 'a venda fica com o Rui');

select is(
  (select c.professional_user_id from public.charge_options(pg_temp.org('a'),
     'f3700000-0000-4000-8000-0000000000a1', pg_temp.svc('a1'), '2027-03-01') c
    where c.sale_id = pg_temp.k('v1')),
  pg_temp.u('03'), 'o Agendar sabe que o pacote está preso ao Rui');
select throws_like($$ select pg_temp.mk('04', '02', 'a1', 'package', pg_temp.k('v1')) $$,
  '%sale_bound_professional%', 'sessão do pacote do Rui com a Ana é recusada');
select lives_ok($$ select pg_temp.mk('05', '03', 'a1', 'package', pg_temp.k('v1')) $$,
  'sessão do pacote com o Rui é gravada');
select throws_like(
  $$ update public.appointments set professional_user_id = pg_temp.u('02') where id = pg_temp.appt('05') $$,
  '%sale_bound_professional%', 'remarcar a sessão do pacote para outro profissional é recusado');
select throws_like(
  $$ update public.sales set professional_user_id = pg_temp.u('02') where id = pg_temp.k('v1') $$,
  '%sale_amount_locked%', 'o profissional da venda não muda por update direto');

-- Pilates (preço igual para todos): a venda não prende.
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
-- Troca do profissional
-- ===========================================================================
reset role;
select pg_temp.act_as('04');
set local role authenticated;
select throws_like(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('v1'), pg_temp.u('02'),
       null, 'Férias do Rui', pg_temp.sale_at(pg_temp.k('v1'))) $$,
  '%forbidden%', 'sem a permissão nova não troca');

reset role;
select pg_temp.act_as('01');
set local role authenticated;
select throws_like(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('v1'), pg_temp.u('02'),
       null, '   ', pg_temp.sale_at(pg_temp.k('v1'))) $$,
  '%reason_required%', 'troca sem justificativa é recusada');
select throws_like(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('v1'), pg_temp.u('02'),
       null, 'Férias do Rui', '2000-01-01 00:00+00') $$,
  '%sale_changed%', 'troca com a venda já mudada por outra pessoa é recusada');
select throws_like(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('v1'), pg_temp.u('05'),
       null, 'Férias do Rui', pg_temp.sale_at(pg_temp.k('v1'))) $$,
  '%professional_not_in_service%', 'troca para quem não faz o serviço é recusada');

-- Uma parcela paga (250 €): novo total abaixo disso é recusado.
reset role;
update public.finance_entries e set status = 'paid', paid_at = now(), paid_method = 'cash'
 where e.id = (select e2.id from public.finance_entries e2 where e2.sale_id = pg_temp.k('v1')
                order by e2.due_date limit 1);
select pg_temp.act_as('01');
set local role authenticated;
select throws_like(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('v1'), pg_temp.u('02'),
       20000, 'Férias do Rui', pg_temp.sale_at(pg_temp.k('v1'))) $$,
  '%total_below_received%', 'novo total abaixo do já recebido é recusado');

-- Sessões da v1: uma passada realizada, uma futura agendada (05, já criada), uma futura desmarcada.
reset role;
select pg_temp.mk('08', '03', 'a1', 'package', pg_temp.k('v1'), '2026-11-02 09:00+00', 'done');
select pg_temp.mk('09', '03', 'a1', 'package', pg_temp.k('v1'), '2027-03-02 09:00+00', 'cancelled');
select pg_temp.act_as('01');
set local role authenticated;
select lives_ok(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('v1'), pg_temp.u('02'),
       40000, 'Férias do Rui', pg_temp.sale_at(pg_temp.k('v1'))) $$,
  'Administrador troca para a Ana com novo total de 400 € e justificativa');
select is((select s.professional_user_id from public.sales s where s.id = pg_temp.k('v1')),
  pg_temp.u('02'), 'a venda passa para a Ana');
-- Valores pela função (a sessão não lê as colunas de valor da tabela, 1.32-J3).
select is((select a.total_cents from public.sale_amounts(pg_temp.org('a'), pg_temp.k('v1')) a),
  40000::bigint, 'o total da venda passa a 400 €');
select is(pg_temp.entries(pg_temp.k('v1')), '25000,paid;15000,pending',
  'o pago fica; o pendente leva a diferença (250 → 150)');
select is(
  (select string_agg(right(a.id::text, 2) || ':' || right(a.professional_user_id::text, 2), ',' order by a.id)
     from public.appointments a where a.sale_id = pg_temp.k('v1')),
  '05:02,08:03,09:03', 'só a sessão futura ainda Agendada passa para a Ana');
-- Lida como dono: a origem não sai pela função da tela.
reset role;
select is(
  (select a.kind || ':' || (a.before ->> 'professional_user_id') || '>' || (a.after ->> 'professional_user_id')
          || ':' || (a.before ->> 'total_cents') || '>' || (a.after ->> 'total_cents') || ':' || a.reason
          || ':' || a.actor_user_id::text || ':' || a.origin
     from public.sale_adjustments a where a.sale_id = pg_temp.k('v1')),
  'professional:' || pg_temp.u('03') || '>' || pg_temp.u('02') || ':50000>40000:Férias do Rui:'
    || pg_temp.u('01') || ':ui',
  'o ajuste guarda antes, depois, justificativa, o autor real e a origem');
set local role authenticated;
select throws_ok(
  $$ insert into public.sale_adjustments (organization_id, sale_id, kind, before, after, reason, actor_user_id)
     values (pg_temp.org('a'), pg_temp.k('v1'), 'price', '{}', '{}', 'forjado', pg_temp.u('04')) $$,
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
  $$ insert into keep select 'v2', pg_temp.reg('05',
       '{"professional_user_id":"37000000-0000-4000-8000-000000000002","full_price_cents":30000,"discount_cents":0,"total_cents":30000,"unit_price_cents":6000}',
       '[{"amount_cents":10000,"due_date":"2027-01-04"},{"amount_cents":10000,"due_date":"2027-02-04"},{"amount_cents":10000,"due_date":"2027-03-04"}]') $$,
  'venda de 300 € com a Ana em 3 parcelas');
select lives_ok(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('v2'), pg_temp.u('03'),
       36000, 'Ana saiu da clínica', pg_temp.sale_at(pg_temp.k('v2'))) $$,
  'troca para o Rui com total de 360 €');
select is(pg_temp.entries(pg_temp.k('v2')), '12000,pending;12000,pending;12000,pending',
  'as 3 parcelas pendentes passam a 120 €');
select lives_ok(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('v2'), pg_temp.u('02'),
       36001, 'Arredondamento', pg_temp.sale_at(pg_temp.k('v2'))) $$,
  'mais 1 centavo');
select is(pg_temp.entries(pg_temp.k('v2')), '12000,pending;12000,pending;12001,pending',
  'a última parcela leva o resto do arredondamento');

-- Sem pendente: a diferença vira um lançamento novo, vencendo hoje.
select lives_ok(
  $$ insert into keep select 'v3', pg_temp.reg('06',
       '{"professional_user_id":"37000000-0000-4000-8000-000000000002","full_price_cents":30000,"discount_cents":0,"total_cents":30000,"unit_price_cents":6000,"payment_mode":"upfront","payment_method":"cash","first_paid":true}',
       '[{"amount_cents":30000,"due_date":"2027-01-04"}]') $$,
  'venda de 300 € paga à vista com a Ana');
select lives_ok(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('v3'), pg_temp.u('03'),
       50000, 'Paciente prefere o Rui', pg_temp.sale_at(pg_temp.k('v3'))) $$,
  'troca para o Rui com total de 500 €');
select is(
  (select string_agg(e.amount_cents || ',' || e.status || ',' || (e.due_date = (now() at time zone 'Europe/Lisbon')::date), ';' order by e.amount_cents desc)
     from public.finance_entries e where e.sale_id = pg_temp.k('v3')),
  '30000,paid,false;20000,pending,true', 'a diferença de 200 € vira um pendente novo, vencendo hoje');

-- Venda por atendimento: muda o valor de cada sessão ainda não cobrada.
select lives_ok(
  $$ insert into keep select 'v4', pg_temp.reg('07', '{"payment_mode":"per_session"}', '[]') $$,
  'venda por atendimento com o Rui (100 € a sessão)');
select pg_temp.mk('10', '03', 'a1', 'package', pg_temp.k('v4'));
select lives_ok(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('v4'), pg_temp.u('02'),
       30000, 'Férias do Rui', pg_temp.sale_at(pg_temp.k('v4'))) $$,
  'troca para a Ana com total de 300 €');
select is(
  (select a.unit_price_cents || ':' || pg_temp.entries(pg_temp.k('v4'))
     from public.sale_amounts(pg_temp.org('a'), pg_temp.k('v4')) a),
  '6000:6000,pending', 'cada sessão passa a 60 €, inclusive o pendente já lançado');

-- Valor por sessão que zeraria: recusado; o resto da divisão fica no total (1.33: não é cortado).
select throws_like(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('v4'), pg_temp.u('02'),
       4, 'Valor pequeno demais', pg_temp.sale_at(pg_temp.k('v4'))) $$,
  '%pending_too_small%', 'total que zeraria o valor de cada sessão é recusado');
select lives_ok(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('v4'), pg_temp.u('02'),
       30004, 'Arredondamento por sessão', pg_temp.sale_at(pg_temp.k('v4'))) $$,
  'total que não divide exato pelas sessões');
select is(
  (select a.total_cents || ':' || a.unit_price_cents
     from public.sale_amounts(pg_temp.org('a'), pg_temp.k('v4')) a),
  '30004:6000', 'o total fica exato (300,04); a sobra vai para a última sessão, não some');

-- Quem troca sem ver valores: só o profissional, nunca o valor.
reset role;
select pg_temp.act_as('06');
set local role authenticated;
select throws_like(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('v2'), pg_temp.u('03'),
       40000, 'Sem ver valores', pg_temp.sale_at(pg_temp.k('v2'))) $$,
  '%forbidden%', 'sem ver os valores da venda não muda o valor');
select lives_ok(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('v2'), pg_temp.u('03'),
       null, 'Só o profissional', pg_temp.sale_at(pg_temp.k('v2'))) $$,
  'troca só o profissional (valor nulo = mantém)');
select is(pg_temp.entries(pg_temp.k('v2')), '12000,pending;12000,pending;12001,pending',
  'valor nulo não mexe nos lançamentos');
-- A função roda com privilégio do banco, mas mover atendimento continua exigindo agenda.edit de
-- quem chama (a guarda da agenda olha o papel da sessão): sem ele, nada muda.
reset role;
select pg_temp.mk('12', '03', 'a1', 'package', pg_temp.k('v2'));
select pg_temp.act_as('06');
set local role authenticated;
select throws_like(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('v2'), pg_temp.u('02'),
       null, 'Sem editar a agenda', pg_temp.sale_at(pg_temp.k('v2'))) $$,
  '%forbidden%', 'sem agenda.edit não move os atendimentos (a troca inteira é desfeita)');
reset role;
select is(
  (select s.professional_user_id from public.sales s where s.id = pg_temp.k('v2')),
  pg_temp.u('03'), 'a venda continua com o Rui');
select pg_temp.act_as('06');
set local role authenticated;

-- Venda cancelada não troca.
reset role;
update public.sales set cancelled_at = now(), cancel_reason = 'teste' where id = pg_temp.k('v3');
select pg_temp.act_as('01');
set local role authenticated;
select throws_like(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('v3'), pg_temp.u('02'),
       null, 'Depois de cancelada', pg_temp.sale_at(pg_temp.k('v3'))) $$,
  '%sale_cancelled%', 'venda cancelada não troca de profissional');

-- ===========================================================================
-- Revisão cega: versão vista obrigatória; profissional que saiu; preço próprio retirado
-- ===========================================================================
select throws_like(
  $$ select public.change_sale_professional(pg_temp.org('a'), pg_temp.k('v2'), pg_temp.u('02'),
       null, 'Sem versão vista', null) $$,
  '%sale_changed%', 'troca sem a versão vista é recusada');

-- Rui sai da clínica: o serviço continua editável com ele na lista.
reset role;
update public.memberships set status = 'inactive'
 where user_id = pg_temp.u('03') and organization_id = pg_temp.org('a');
select pg_temp.act_as('01');
set local role authenticated;
select lives_ok(
  $$ select public.save_service(pg_temp.org('a'), pg_temp.fisio_json(), '[]', '[]', null,
       pg_temp.fisio_profs()) $$,
  'serviço com profissional que saiu da clínica continua editável');
select throws_like(
  $$ insert into public.service_professionals (organization_id, service_id, user_id)
     values (pg_temp.org('a'), pg_temp.svc('a3'), pg_temp.u('03')) $$,
  '%not_a_professional%', 'quem saiu da clínica não entra na lista de outro serviço');

-- Sem preço próprio, a venda deixa de prender (agenda e Agendar usam o mesmo critério da troca).
select lives_ok(
  $$ select public.save_service(pg_temp.org('a'), pg_temp.fisio_json(), '[]', '[]', null,
       '[{"user_id":"37000000-0000-4000-8000-000000000002","single_price_cents":null,"packs":[]},
         {"user_id":"37000000-0000-4000-8000-000000000003","single_price_cents":null,"packs":[]}]') $$,
  'preços próprios retirados do Fisio');
select is(
  (select c.professional_user_id from public.charge_options(pg_temp.org('a'),
     'f3700000-0000-4000-8000-0000000000a1', pg_temp.svc('a1'), '2027-03-01') c
    where c.sale_id = pg_temp.k('v4')),
  null, 'o Agendar não prende mais o pacote');
reset role;
update public.memberships set status = 'active'
 where user_id = pg_temp.u('03') and organization_id = pg_temp.org('a');
select pg_temp.act_as('01');
set local role authenticated;
select lives_ok($$ select pg_temp.mk('11', '03', 'a1', 'package', pg_temp.k('v4')) $$,
  'sessão do pacote antes preso à Ana pode ser com o Rui');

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
select throws_like(
  $$ select public.change_sale_professional(pg_temp.org('b'), pg_temp.k('v2'), pg_temp.u('07'),
       null, 'Invasão', pg_temp.sale_at(pg_temp.k('v2'))) $$,
  '%sale_not_found%', 'nem passando a própria clínica');
select throws_ok(
  $$ insert into public.service_professionals (organization_id, service_id, user_id)
     values (pg_temp.org('b'), pg_temp.svc('a1'), pg_temp.u('07')) $$,
  '23503', null, 'clínica B não liga profissional a serviço de A');

select * from finish();
rollback;
