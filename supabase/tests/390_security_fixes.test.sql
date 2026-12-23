-- Tarefa 1.32 PR 2: correções da auditoria de segurança de 07/12 no banco.
--  C: public.log_event deixa de ser chamável pela API; paciente tem de ser da clínica.
--  D: o convite não revela se o e-mail tem conta (só o servidor, como service_role, sabe).
--  I: preço do atendimento avulso vem do serviço; mudar só com agenda.price_override e justificativa.
--  J: 1ª parcela paga só com sales.first_paid; equipe sem team_view só vê nome e cor; valores de
--     ajuste da venda só com sales.finance_view.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(104);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;
-- 1.33: as vendas de pacote semeadas aqui são "vendas antigas" (sem pack); a regra do pack (pack_required, pack_mismatch,
-- pack_price_mismatch) é provada no 392. O gatilho volta ao normal no rollback.
alter table public.sales disable trigger sales_check_pack;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a3900000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-390-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 20),
  ('b3900000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-390-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 20);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-390-%';

insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
select ('39000000-0000-4000-8000-00000000000' || n)::uuid, 'u' || n || '@teste390.local', now(),
       jsonb_build_object('full_name', 'Pessoa ' || n)
  from unnest(array['1', '2', '3', '4', '8']) as n;
-- Contas fora das clínicas: uma confirmada e uma que nunca aceitou convite.
insert into auth.users (id, email, email_confirmed_at) values
  ('39000000-0000-4000-8000-0000000000c1', 'conta@teste390.local', now()),
  ('39000000-0000-4000-8000-0000000000c2', 'pendente@teste390.local', null);

-- 1 admin A; 2 profissional A; 8 admin B.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('39000000-0000-4000-8000-00000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3900000-0000-4000-8000-00000000000a'::uuid, '1', 'administrative', 'Administrador(a)'),
    ('a3900000-0000-4000-8000-00000000000a'::uuid, '2', 'health_professional', 'Profissional'),
    ('b3900000-0000-4000-8000-00000000000b'::uuid, '8', 'administrative', 'Administrador(a)')
  ) as v(org, n, kind, role_name);

-- O paciente de A é do profissional 2 (o perfil Profissional vê só os seus).
insert into public.patients (id, organization_id, full_name, created_by) values
  ('f3900000-0000-4000-8000-0000000000a1', 'a3900000-0000-4000-8000-00000000000a', 'Paciente A',
   '39000000-0000-4000-8000-000000000002'),
  ('f3900000-0000-4000-8000-0000000000b1', 'b3900000-0000-4000-8000-00000000000b', 'Paciente B', null),
  -- Paciente de A que não é do profissional 2 ("só os meus" não vê o nome).
  ('f3900000-0000-4000-8000-0000000000a2', 'a3900000-0000-4000-8000-00000000000a', 'Paciente Alheio', null);

-- Convite pendente em A (some da lista de quem não tem "Ver equipe").
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id, job_title,
    invite_message, invited_at)
select 'a3900000-0000-4000-8000-00000000000a', '39000000-0000-4000-8000-0000000000c2', 'health_professional',
       'invited', r.id, 'Recepcionista', 'Bem-vinda', now()
  from public.roles r where r.organization_id = 'a3900000-0000-4000-8000-00000000000a' and r.name = 'Profissional';
update public.memberships set job_title = 'Fisioterapeuta'
 where user_id = '39000000-0000-4000-8000-000000000002';

-- Serviço avulso de 50 € (Fisio) e um pacote (Pilates), sem preço por profissional.
insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents) values
  ('e3900000-0000-4000-8000-0000000000a1', 'a3900000-0000-4000-8000-00000000000a', 'Fisio', 30, true, false, false, 5000),
  ('e3900000-0000-4000-8000-0000000000a2', 'a3900000-0000-4000-8000-00000000000a', 'Pilates', 30, false, true, false, 2000);

create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '39000000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a3900000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b3900000-0000-4000-8000-00000000000b'::uuid
$$;
grant execute on function pg_temp.act_as(text), pg_temp.a(), pg_temp.b() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- C. public.log_event fechada
-- ---------------------------------------------------------------------------
select is(has_function_privilege('authenticated', 'public.log_event(uuid, text, text, text, uuid, jsonb)', 'execute'),
  false, 'a sessão não chama log_event pela API');
select is(has_function_privilege('anon', 'public.log_event(uuid, text, text, text, uuid, jsonb)', 'execute'),
  false, 'nem sem login');

-- As funções do banco continuam registrando (como dono, com a sessão do membro).
select pg_temp.act_as('1');
select lives_ok(
  $$select public.log_event(pg_temp.a(), 'read', 'public.patients', 'x', 'f3900000-0000-4000-8000-0000000000a1', '{}')$$,
  'paciente da clínica: registra');
select throws_like(
  $$select public.log_event(pg_temp.a(), 'read', 'public.patients', 'x', 'f3900000-0000-4000-8000-0000000000b1', '{}')$$,
  '%invalid_event%', 'paciente de outra clínica: invalid_event');

-- ---------------------------------------------------------------------------
-- D. Convite sem revelar se o e-mail tem conta
-- ---------------------------------------------------------------------------
set local role authenticated;
select is(public.team_check_invite(pg_temp.a(), 'Conta@teste390.local'), 'ok',
  'e-mail com conta: só ok');
select is(public.team_check_invite(pg_temp.a(), 'ninguem@teste390.local'), 'ok',
  'e-mail sem conta: o mesmo ok');
select throws_like(
  $$select public.team_invite_kind(pg_temp.a(), 'conta@teste390.local')$$,
  '%permission denied%', 'a sessão não executa team_invite_kind');
reset role;
select is(has_function_privilege('service_role', 'public.team_invite_kind(uuid, text)', 'execute'),
  true, 'o servidor (service_role) executa team_invite_kind');
set local role service_role;
select is(public.team_invite_kind(pg_temp.a(), 'CONTA@teste390.local'), 'existing_user',
  'conta confirmada: existing_user (sem diferenciar caixa)');
select is(public.team_invite_kind(pg_temp.a(), 'pendente@teste390.local'), 'new_user',
  'conta que nunca aceitou: new_user');
select is(public.team_invite_kind(pg_temp.a(), 'ninguem@teste390.local'), 'new_user',
  'sem conta: new_user');
select throws_like(
  $$select public.team_invite_kind(pg_temp.a(), 'isto nao e email')$$,
  '%invalid_email%', 'e-mail inválido é recusado');
reset role;
select is(
  (select count(*)::integer from information_schema.parameters
    where specific_schema = 'public' and parameter_name = 'kind' and parameter_mode = 'OUT'
      and specific_name like 'team_invite_target%'),
  0, 'team_invite_target não devolve mais o tipo de conta');
select is(
  (select count(*)::integer from information_schema.parameters
    where specific_schema = 'public' and parameter_name = 'email' and parameter_mode = 'OUT'
      and specific_name like 'team_invite_target%'),
  1, 'mas continua devolvendo o e-mail (o servidor calcula o tipo)');


-- ---------------------------------------------------------------------------
-- I. Preço do atendimento avulso vem do serviço
-- ---------------------------------------------------------------------------
create function pg_temp.appt(p_price bigint, p_note text default null, p_id uuid default gen_random_uuid())
returns uuid language sql as $$
  insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
      starts_at, duration_min, charge_kind, price_cents, price_note)
  values (p_id, 'a3900000-0000-4000-8000-00000000000a', 'f3900000-0000-4000-8000-0000000000a1',
      'e3900000-0000-4000-8000-0000000000a1', '39000000-0000-4000-8000-000000000002',
      '2030-03-04 10:00+00', 30, 'single', p_price, p_note)
  returning id
$$;
grant execute on function pg_temp.appt(bigint, text, uuid) to authenticated;

select ok(exists (select 1 from public.permission_catalog where key = 'agenda.price_override'),
  'permissão nova agenda.price_override no catálogo');

-- 2 = Profissional: agenda.create, sem agenda.price_override.
select pg_temp.act_as('2');
set local role authenticated;
select throws_like($$select pg_temp.appt(5000)$$, '%price_not_allowed%',
  'preço (mesmo o de tabela) sem ver valores: recusa');
select lives_ok($$select pg_temp.appt(null)$$, 'preço nulo sem ver valores: nasce com o de tabela');
select throws_like($$select pg_temp.appt(4000, 'Desconto')$$, '%price_not_allowed%',
  'preço diferente sem a permissão: recusa (mesmo com justificativa)');
select pg_temp.act_as('1');
select throws_like($$select pg_temp.appt(4000)$$, '%price_note_required%',
  'com a permissão e sem justificativa: recusa');
select lives_ok($$select pg_temp.appt(4000, 'Paciente da casa', 'aa390000-0000-4000-8000-000000000001')$$,
  'com a permissão e a justificativa: grava');
reset role;
select is(
  (select row(price_cents, price_note, price_changed_by)::text from public.appointments
    where id = 'aa390000-0000-4000-8000-000000000001'),
  row(4000::bigint, 'Paciente da casa', '39000000-0000-4000-8000-000000000001'::uuid)::text,
  'grava o preço, a justificativa e quem mudou');
-- Mudar só a hora de um atendimento com preço alterado não exige nada.
select pg_temp.act_as('2');
set local role authenticated;
select lives_ok(
  $$update public.appointments set starts_at = '2030-03-04 11:00+00'
     where id = 'aa390000-0000-4000-8000-000000000001'$$,
  'mudar só a hora não exige a permissão');
select throws_like(
  $$update public.appointments set price_cents = 3000 where id = 'aa390000-0000-4000-8000-000000000001'$$,
  '%price_not_allowed%', 'mudar o preço sem a permissão: recusa');
reset role;

-- ---------------------------------------------------------------------------
-- J1. 1ª parcela paga na venda só com sales.first_paid
-- ---------------------------------------------------------------------------
select ok(exists (select 1 from public.permission_catalog where key = 'sales.first_paid'),
  'permissão nova sales.first_paid no catálogo');
create function pg_temp.sale(p_req text, p_first_paid boolean) returns uuid language sql as $$
  select public.register_sale('a3900000-0000-4000-8000-00000000000a',
    jsonb_build_object('client_request_id', ('ce390000-0000-4000-8000-0000000000' || p_req)::uuid,
      'patient_id', 'f3900000-0000-4000-8000-0000000000a1',
      'service_id', 'e3900000-0000-4000-8000-0000000000a2', 'kind', 'package', 'quantity', 2,
      'full_price_cents', 4000, 'discount_cents', 0, 'total_cents', 4000, 'unit_price_cents', 2000,
      'payment_mode', 'upfront', 'first_paid', p_first_paid),
    '[{"amount_cents":4000,"due_date":"2030-03-04"}]'::jsonb, '[]'::jsonb)
$$;
grant execute on function pg_temp.sale(text, boolean) to authenticated;
-- O Profissional de fábrica nasce sem sales.create (1.43; vender exige sales.finance_view): só para estes
-- dois testes ele ganha as duas, e devolve logo depois (o resto do arquivo o quer sem valores).
insert into public.role_permissions (role_id, organization_id, permission_key)
select r.id, r.organization_id, k
  from public.roles r, unnest(array['sales.finance_view', 'sales.create']) as k
 where r.organization_id = 'a3900000-0000-4000-8000-00000000000a' and r.name = 'Profissional';
select pg_temp.act_as('2');
set local role authenticated;
select throws_like($$select pg_temp.sale('01', true)$$, '%forbidden_first_paid%',
  'sem a permissão: venda com a 1ª parcela paga é recusada');
select lives_ok($$select pg_temp.sale('02', false)$$, 'sem a permissão: venda normal grava');
reset role;
delete from public.role_permissions rp using public.roles r
 where rp.role_id = r.id and r.organization_id = 'a3900000-0000-4000-8000-00000000000a'
   and r.name = 'Profissional' and rp.permission_key = 'sales.create';
delete from public.role_permissions rp using public.roles r
 where rp.role_id = r.id and r.organization_id = 'a3900000-0000-4000-8000-00000000000a'
   and r.name = 'Profissional' and rp.permission_key = 'sales.finance_view';
set local role authenticated;
select pg_temp.act_as('1');
select lives_ok($$select pg_temp.sale('03', true)$$, 'Administrador: 1ª parcela paga grava');
reset role;

-- ---------------------------------------------------------------------------
-- J2. Equipe sem "Ver equipe": nome e cor, sem cargo, e-mail nem convite
-- ---------------------------------------------------------------------------
select pg_temp.act_as('2');
set local role authenticated;
select is((select count(*)::integer from public.memberships where organization_id = pg_temp.a()), 1,
  'sem team_view: lê só a própria linha de vínculo');
select is(
  (select count(*)::integer from public.org_directory(pg_temp.a()) d where d.status = 'invited'), 0,
  'sem team_view: convite pendente (com parte do e-mail) não aparece');
select is(
  (select count(*)::integer from public.org_directory(pg_temp.a()) d
    where d.job_title is not null and d.user_id <> '39000000-0000-4000-8000-000000000002'),
  0, 'sem team_view: cargo de colega não sai');
select ok(
  (select d.display_name is not null and d.collaborator_type is not null
     from public.org_directory(pg_temp.a()) d where d.user_id = '39000000-0000-4000-8000-000000000001'),
  'sem team_view: nome e tipo do colega continuam (a agenda precisa)');
select is(
  (select m.name from public.member_names(pg_temp.a(), array['39000000-0000-4000-8000-0000000000c2'::uuid]) m),
  null, 'sem team_view: member_names não devolve parte do e-mail do convidado');
select pg_temp.act_as('1');
select is(
  (select count(*)::integer from public.org_directory(pg_temp.a()) d where d.status = 'invited'), 1,
  'com team_view (Administrador): o convite aparece');
select is((select count(*)::integer from public.memberships where organization_id = pg_temp.a()), 3,
  'com team_view: lê os vínculos da clínica');
reset role;

-- ---------------------------------------------------------------------------
-- J3. Nome do paciente e valores da venda só para quem pode
-- ---------------------------------------------------------------------------
-- 2 (Profissional) tem sales.view, sem valores da venda nem financeiro.
select pg_temp.act_as('2');
set local role authenticated;
select is(
  (public.sale_summary(pg_temp.a(),
     (select s.id from public.sales s where s.client_request_id = 'ce390000-0000-4000-8000-000000000002')) ->> 'total_cents'),
  null, 'sale_summary sem valores da venda: total nulo');
reset role;

-- Venda do paciente alheio (feita pelo Administrador): o Profissional vê a venda, sem o nome.
select pg_temp.act_as('1');
set local role authenticated;
select public.register_sale('a3900000-0000-4000-8000-00000000000a',
  jsonb_build_object('client_request_id', 'ce390000-0000-4000-8000-000000000004'::uuid,
    'patient_id', 'f3900000-0000-4000-8000-0000000000a2',
    'service_id', 'e3900000-0000-4000-8000-0000000000a2', 'kind', 'package', 'quantity', 2,
    'full_price_cents', 4000, 'discount_cents', 0, 'total_cents', 4000, 'unit_price_cents', 2000,
    'payment_mode', 'upfront'),
  '[{"amount_cents":4000,"due_date":"2030-03-04"}]'::jsonb, '[]'::jsonb);
-- Um ajuste de sessões, para o histórico ter valores.
select public.adjust_sale(pg_temp.a(),
  (select s.id from public.sales s where s.client_request_id = 'ce390000-0000-4000-8000-000000000004'),
  null, 3, 'Uma sessão a mais',
  (select s.updated_at from public.sales s where s.client_request_id = 'ce390000-0000-4000-8000-000000000004'));
select pg_temp.act_as('2');
select is(
  (public.sale_summary(pg_temp.a(),
     (select s.id from public.sales s where s.client_request_id = 'ce390000-0000-4000-8000-000000000004'))
   ->> 'patient_name'),
  null, '"só os meus": sale_summary sem o nome do paciente alheio');
select is(
  (public.sale_summary(pg_temp.a(),
     (select s.id from public.sales s where s.client_request_id = 'ce390000-0000-4000-8000-000000000002'))
   ->> 'patient_name'),
  'Paciente A', 'paciente do próprio profissional: o nome sai');
select is(
  (select count(*)::integer from public.sale_adjustment_list(pg_temp.a(),
     (select s.id from public.sales s where s.client_request_id = 'ce390000-0000-4000-8000-000000000004')) a
    where a.before ? 'total_cents' or a.after ? 'total_cents'),
  0, 'histórico de ajustes sem valores para quem não vê os valores da venda');
select is(
  (select count(*)::integer from public.sale_adjustment_list(pg_temp.a(),
     (select s.id from public.sales s where s.client_request_id = 'ce390000-0000-4000-8000-000000000004')) a
    where (a.after ->> 'quantity')::int = 3),
  1, 'mas mostra o ajuste (sessões)');
select pg_temp.act_as('1');
select is(
  (select count(*)::integer from public.sale_adjustment_list(pg_temp.a(),
     (select s.id from public.sales s where s.client_request_id = 'ce390000-0000-4000-8000-000000000004')) a
    where a.after ? 'total_cents'),
  1, 'com sales.finance_view os valores saem');
reset role;

-- ---------------------------------------------------------------------------
-- 1.32 PR 2 (J3 da auditoria): A, C, D, E, H
-- ---------------------------------------------------------------------------
-- A. Valores da venda não saem da tabela pela API, nem para quem pode vê-los (só pela função).
select pg_temp.act_as('2');
set local role authenticated;
select throws_ok($$select total_cents from public.sales$$, '42501', null,
  'A: sem valores da venda, total_cents da tabela é recusado');
select throws_ok($$select full_price_cents, discount_cents from public.sales$$, '42501', null,
  'A: preço cheio e desconto também');
select throws_ok($$select unit_price_cents from public.sales$$, '42501', null,
  'A: valor por sessão também');
select lives_ok($$select id, quantity, kind, payment_mode, sold_on from public.sales$$,
  'A: as colunas sem valor continuam legíveis');
select is_empty(
  $$select * from public.sale_amounts(pg_temp.a(),
      (select s.id from public.sales s where s.client_request_id = 'ce390000-0000-4000-8000-000000000002'))$$,
  'A: sale_amounts sem sales.finance_view não devolve nada');
select pg_temp.act_as('1');
select throws_ok($$select total_cents from public.sales$$, '42501', null,
  'A: nem o Administrador lê a coluna direto (só pela função)');
select is(
  (select row(a.full_price_cents, a.discount_cents, a.total_cents, a.unit_price_cents)::text
     from public.sale_amounts(pg_temp.a(),
       (select s.id from public.sales s where s.client_request_id = 'ce390000-0000-4000-8000-000000000002')) a),
  row(4000::bigint, 0::bigint, 4000::bigint, 2000::bigint)::text,
  'A: com sales.finance_view, sale_amounts devolve os valores');
reset role;

-- D. sale_summary sem o id do paciente fora do alcance.
select pg_temp.act_as('2');
set local role authenticated;
select is(
  (public.sale_summary(pg_temp.a(),
     (select s.id from public.sales s where s.client_request_id = 'ce390000-0000-4000-8000-000000000004'))
   ->> 'patient_id'),
  null, 'D: "só os meus": sale_summary sem o id do paciente alheio');
select is(
  (public.sale_summary(pg_temp.a(),
     (select s.id from public.sales s where s.client_request_id = 'ce390000-0000-4000-8000-000000000002'))
   ->> 'patient_id'),
  'f3900000-0000-4000-8000-0000000000a1', 'D: paciente do próprio profissional: o id sai');
reset role;

-- C. Financeiro com "só os meus": 3 vê o financeiro, e só os próprios pacientes.
insert into public.roles (id, organization_id, name) values
  ('a3900000-0000-4000-8000-0000000000f1', 'a3900000-0000-4000-8000-00000000000a', 'Financeiro só os meus');
insert into public.role_permissions (role_id, organization_id, permission_key, scope) values
  ('a3900000-0000-4000-8000-0000000000f1', 'a3900000-0000-4000-8000-00000000000a', 'finance.view', null),
  ('a3900000-0000-4000-8000-0000000000f1', 'a3900000-0000-4000-8000-00000000000a', 'patients.view', 'own');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id) values
  ('a3900000-0000-4000-8000-00000000000a', '39000000-0000-4000-8000-000000000003', 'administrative',
   'active', 'a3900000-0000-4000-8000-0000000000f1');
-- Paciente do próprio 3 (criado por ele: o gatilho grava a sessão como autora) e o recebimento
-- pago do paciente alheio.
select pg_temp.act_as('3');
insert into public.patients (id, organization_id, full_name, created_by) values
  ('f3900000-0000-4000-8000-0000000000a3', 'a3900000-0000-4000-8000-00000000000a', 'Paciente do 3',
   '39000000-0000-4000-8000-000000000003');
update public.finance_entries set status = 'paid', paid_at = now(), paid_method = planned_method
 where sale_id = (select s.id from public.sales s where s.client_request_id = 'ce390000-0000-4000-8000-000000000004');
-- O id fica guardado aqui (quem só vê o financeiro não lê a venda para achá-lo).
create temp table t390_entry on commit drop as
  select e.id from public.finance_entries e
   where e.sale_id = (select s.id from public.sales s
                       where s.client_request_id = 'ce390000-0000-4000-8000-000000000004')
   limit 1;
grant select on t390_entry to authenticated;
create function pg_temp.alheio_entry() returns uuid language sql stable as $$
  select id from t390_entry
$$;
grant execute on function pg_temp.alheio_entry() to authenticated;
insert into public.finance_entries (organization_id, kind, description, amount_cents, due_date,
    category_id, patient_id)
select 'a3900000-0000-4000-8000-00000000000a', 'income', 'Avulso do 3', 1000, '2030-03-04', c.id,
       'f3900000-0000-4000-8000-0000000000a3'
  from public.finance_categories c
 where c.organization_id = 'a3900000-0000-4000-8000-00000000000a' and c.kind = 'income'
   and c.default_key = 'sales';

select pg_temp.act_as('3');
set local role authenticated;
select is(
  (select l.full_name from public.finance_patient_labels(pg_temp.a(),
     array['f3900000-0000-4000-8000-0000000000a2'::uuid]) l),
  null, 'C: "só os meus" no financeiro: nome do paciente alheio nulo');
select is(
  (select l.full_name from public.finance_patient_labels(pg_temp.a(),
     array['f3900000-0000-4000-8000-0000000000a3'::uuid]) l),
  'Paciente do 3', 'C: paciente do próprio: o nome sai');
select is(public.finance_receipt(pg_temp.a(), pg_temp.alheio_entry()) -> 'payer' ->> 'name', null,
  'C: recibo do paciente alheio sem o nome de quem pagou');
select is(public.finance_receipt(pg_temp.a(), pg_temp.alheio_entry()) -> 'payer' ->> 'tax_id', null,
  'C: nem o número fiscal');
select pg_temp.act_as('1');
select is(public.finance_receipt(pg_temp.a(), pg_temp.alheio_entry()) -> 'payer' ->> 'name',
  'Paciente Alheio', 'C: com alcance de equipe (Administrador) o nome sai');
reset role;

-- C (decisão do controlador): só o financeiro, sem "Ver pacientes" nenhum, continua vendo o nome
-- no financeiro e no recibo (o recibo precisa de quem pagou). Só "só os meus" esconde o alheio.
insert into auth.users (id, email, email_confirmed_at) values
  ('39000000-0000-4000-8000-000000000006', 'u6@teste390.local', now());
insert into public.roles (id, organization_id, name) values
  ('a3900000-0000-4000-8000-0000000000f6', 'a3900000-0000-4000-8000-00000000000a', 'Só financeiro');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('a3900000-0000-4000-8000-0000000000f6', 'a3900000-0000-4000-8000-00000000000a', 'finance.view');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id) values
  ('a3900000-0000-4000-8000-00000000000a', '39000000-0000-4000-8000-000000000006', 'administrative',
   'active', 'a3900000-0000-4000-8000-0000000000f6');
select pg_temp.act_as('6');
set local role authenticated;
select is(
  (select l.full_name from public.finance_patient_labels(pg_temp.a(),
     array['f3900000-0000-4000-8000-0000000000a2'::uuid]) l),
  'Paciente Alheio', 'C: só o financeiro (sem "Ver pacientes"): o nome sai no financeiro');
select is(public.finance_receipt(pg_temp.a(), pg_temp.alheio_entry()) -> 'payer' ->> 'name',
  'Paciente Alheio', 'C: só o financeiro: o recibo sai com quem pagou');
reset role;

-- E. Isolamento entre clínicas das funções alteradas: venda e convite em B.
insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents) values
  ('e3900000-0000-4000-8000-0000000000b1', 'b3900000-0000-4000-8000-00000000000b', 'Fisio B', 30, true, true, false, 7000);
insert into public.sales (organization_id, patient_id, service_id, kind, quantity, full_price_cents,
    discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id)
values ('b3900000-0000-4000-8000-00000000000b', 'f3900000-0000-4000-8000-0000000000b1',
    'e3900000-0000-4000-8000-0000000000b1', 'package', 2, 9000, 0, 9000, 4500, 'per_session',
    'ce390000-0000-4000-8000-0000000000b1');
-- O id fica guardado aqui: a sessão de A não lê a venda de B (sem isto o id chegaria nulo).
create temp table t390_sale_b on commit drop as
  select s.id from public.sales s where s.client_request_id = 'ce390000-0000-4000-8000-0000000000b1';
grant select on t390_sale_b to authenticated;
create function pg_temp.sale_b() returns uuid language sql stable as $$
  select id from t390_sale_b
$$;
grant execute on function pg_temp.sale_b() to authenticated;
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id, invited_at)
select 'b3900000-0000-4000-8000-00000000000b', '39000000-0000-4000-8000-0000000000c1', 'health_professional',
       'invited', r.id, now()
  from public.roles r where r.organization_id = 'b3900000-0000-4000-8000-00000000000b' and r.name = 'Profissional';

-- 1 é Administrador de A (tem tudo em A) e nada em B.
select pg_temp.act_as('1');
set local role authenticated;
select is(public.sale_summary(pg_temp.b(), pg_temp.sale_b()), null,
  'E: sale_summary com a clínica B: nulo');
select is(public.sale_summary(pg_temp.a(), pg_temp.sale_b()), null,
  'E: venda de B pedida com a clínica A: nulo');
select throws_like($$select * from public.sale_adjustment_list(pg_temp.b(), pg_temp.sale_b())$$,
  '%forbidden%', 'E: sale_adjustment_list com a clínica B: recusa');
select is_empty($$select * from public.sale_adjustment_list(pg_temp.a(), pg_temp.sale_b())$$,
  'E: ajustes da venda de B pedidos com a clínica A: vazio');
select is_empty($$select * from public.sale_amounts(pg_temp.b(), pg_temp.sale_b())$$,
  'E: sale_amounts com a clínica B: vazio');
select is_empty($$select * from public.sale_amounts(pg_temp.a(), pg_temp.sale_b())$$,
  'E: valores da venda de B pedidos com a clínica A: vazio');
select throws_like($$select * from public.org_directory(pg_temp.b())$$, '%not_member%',
  'E: org_directory com a clínica B: recusa');
select is_empty(
  $$select * from public.member_names(pg_temp.b(), array['39000000-0000-4000-8000-000000000008'::uuid])$$,
  'E: member_names com a clínica B: vazio');
select is_empty(
  $$select * from public.member_names(pg_temp.a(), array['39000000-0000-4000-8000-000000000008'::uuid])$$,
  'E: membro de B pedido com a clínica A: vazio');
select throws_like(
  $$select * from public.team_invite_target(pg_temp.b(),
      (select m.id from public.memberships m where m.organization_id = pg_temp.b() and m.status = 'invited'))$$,
  '%forbidden%', 'E: team_invite_target com a clínica B: recusa');
select throws_like(
  $$insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
      starts_at, duration_min, charge_kind, price_cents, price_note)
    values (pg_temp.b(), 'f3900000-0000-4000-8000-0000000000b1', 'e3900000-0000-4000-8000-0000000000b1',
      '39000000-0000-4000-8000-000000000008', '2030-03-04 10:00+00', 30, 'single', 100, 'Desconto')$$,
  '%price_not_allowed%', 'E: gatilho de preço: alterar preço em B com a permissão só em A é recusado');
reset role;

-- H. app.table_single_price só pelo gatilho (dono), não pela sessão.
select is(has_function_privilege('authenticated', 'app.table_single_price(uuid, uuid, uuid)', 'execute'),
  false, 'H: a sessão não executa app.table_single_price');
select is(has_function_privilege('anon', 'app.table_single_price(uuid, uuid, uuid)', 'execute'),
  false, 'H: nem sem login');

-- F (caracterização do gatilho): trocar o profissional de um avulso sem agenda.price_override.
-- 4 entra em A na lista do Fisio com uma linha antiga de preço próprio (60 €), que desde a 1.33
-- parte 2 não vale: o preço de tabela é o do serviço (50 €) para qualquer profissional.
-- 5 = Recepção: edita a agenda da equipe, sem agenda.price_override.
insert into auth.users (id, email, email_confirmed_at) values
  ('39000000-0000-4000-8000-000000000005', 'u5@teste390.local', now());
insert into public.roles (id, organization_id, name) values
  ('a3900000-0000-4000-8000-0000000000f5', 'a3900000-0000-4000-8000-00000000000a', 'Recepção');
insert into public.role_permissions (role_id, organization_id, permission_key, scope) values
  ('a3900000-0000-4000-8000-0000000000f5', 'a3900000-0000-4000-8000-00000000000a', 'agenda.view', 'team'),
  ('a3900000-0000-4000-8000-0000000000f5', 'a3900000-0000-4000-8000-00000000000a', 'agenda.edit', 'team');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id) values
  ('a3900000-0000-4000-8000-00000000000a', '39000000-0000-4000-8000-000000000005', 'administrative',
   'active', 'a3900000-0000-4000-8000-0000000000f5');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select 'a3900000-0000-4000-8000-00000000000a', '39000000-0000-4000-8000-000000000004',
       'health_professional', 'active', r.id
  from public.roles r where r.organization_id = 'a3900000-0000-4000-8000-00000000000a' and r.name = 'Profissional';
insert into public.service_professionals (organization_id, service_id, user_id, single_price_cents) values
  ('a3900000-0000-4000-8000-00000000000a', 'e3900000-0000-4000-8000-0000000000a1',
   '39000000-0000-4000-8000-000000000002', null),
  ('a3900000-0000-4000-8000-00000000000a', 'e3900000-0000-4000-8000-0000000000a1',
   '39000000-0000-4000-8000-000000000004', 6000);
insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, price_cents)
values
  ('aa390000-0000-4000-8000-0000000000f1', 'a3900000-0000-4000-8000-00000000000a',
   'f3900000-0000-4000-8000-0000000000a1', 'e3900000-0000-4000-8000-0000000000a1',
   '39000000-0000-4000-8000-000000000002', '2030-03-05 10:00+00', 30, 'single', 5000),
  ('aa390000-0000-4000-8000-0000000000f2', 'a3900000-0000-4000-8000-00000000000a',
   'f3900000-0000-4000-8000-0000000000a1', 'e3900000-0000-4000-8000-0000000000a1',
   '39000000-0000-4000-8000-000000000002', '2030-03-05 11:00+00', 30, 'single', 5000);
select pg_temp.act_as('5');
set local role authenticated;
select throws_like(
  $$update public.appointments set professional_user_id = '39000000-0000-4000-8000-000000000004',
       price_cents = 6000, price_note = null
     where id = 'aa390000-0000-4000-8000-0000000000f1'$$,
  '%price_not_allowed%', 'F: troca de profissional com preço fora da tabela do serviço: recusa');
select lives_ok(
  $$update public.appointments set professional_user_id = '39000000-0000-4000-8000-000000000004'
     where id = 'aa390000-0000-4000-8000-0000000000f2'$$,
  'F: troca de profissional mantendo o preço do serviço: aceita sem a permissão');
reset role;
select is(
  (select row(professional_user_id, price_cents, price_note, price_changed_by, price_changed_at)::text
     from public.appointments where id = 'aa390000-0000-4000-8000-0000000000f2'),
  row('39000000-0000-4000-8000-000000000004'::uuid, 5000::bigint, null::text, null::uuid,
      null::timestamptz)::text,
  'F: preço de tabela: sem justificativa nem autor da alteração');

-- G1 (conferência de tela da 1.29): editar o total não muda o "Valor cheio" enquanto o total
-- novo não passa dele; a diferença vira desconto. Acima do cheio, o cheio acompanha e o desconto zera.
select pg_temp.act_as('1');
set local role authenticated;
select public.register_sale('a3900000-0000-4000-8000-00000000000a',
  jsonb_build_object('client_request_id', 'ce390000-0000-4000-8000-0000000000d1'::uuid,
    'patient_id', 'f3900000-0000-4000-8000-0000000000a1',
    'service_id', 'e3900000-0000-4000-8000-0000000000a2', 'kind', 'package', 'quantity', 3,
    'full_price_cents', 6000, 'discount_cents', 0, 'total_cents', 6000, 'unit_price_cents', 2000,
    'payment_mode', 'upfront'),
  '[{"amount_cents":6000,"due_date":"2030-03-04"}]'::jsonb, '[]'::jsonb);
create function pg_temp.sale_g1() returns uuid language sql stable as $$
  select s.id from public.sales s where s.client_request_id = 'ce390000-0000-4000-8000-0000000000d1'
$$;
reset role;
grant execute on function pg_temp.sale_g1() to authenticated;
set local role authenticated;
select public.adjust_sale(pg_temp.a(), pg_temp.sale_g1(), 5500, null, 'Desconto combinado',
  (select s.updated_at from public.sales s where s.id = pg_temp.sale_g1()));
reset role;
select is(
  (select row(full_price_cents, discount_cents, total_cents)::text from public.sales where id = pg_temp.sale_g1()),
  row(6000::bigint, 500::bigint, 5500::bigint)::text,
  'G1: total abaixo do cheio: o cheio fica e a diferença vira desconto');
set local role authenticated;
select public.adjust_sale(pg_temp.a(), pg_temp.sale_g1(), 7000, null, 'Valor corrigido',
  (select s.updated_at from public.sales s where s.id = pg_temp.sale_g1()));
reset role;
select is(
  (select row(full_price_cents, discount_cents, total_cents)::text from public.sales where id = pg_temp.sale_g1()),
  row(7000::bigint, 0::bigint, 7000::bigint)::text,
  'G1: total acima do cheio: o cheio passa a ser o total e o desconto zera');
set local role authenticated;
select public.adjust_sale(pg_temp.a(), pg_temp.sale_g1(), 6500, null, 'Desconto de novo',
  (select s.updated_at from public.sales s where s.id = pg_temp.sale_g1()));
reset role;
select is(
  (select row(full_price_cents, discount_cents, total_cents)::text from public.sales where id = pg_temp.sale_g1()),
  row(7000::bigint, 500::bigint, 6500::bigint)::text,
  'G1: descer de novo mantém o cheio atual (700) e o desconto é a diferença');

-- ---------------------------------------------------------------------------
-- I1 (decisão do dono, 08/12): cancelar a venda desmarca os atendimentos futuros dela, com o
-- motivo de sistema "Venda cancelada". Realizados, faltas e os já passados não mudam.
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::integer from public.appointment_status_reasons r
    where r.organization_id = pg_temp.a() and r.system_key = 'sale_cancelled'
      and r.label = 'Venda cancelada' and r.applies_cancelled and not r.applies_no_show),
  1, 'I1: clínica nova já nasce com o motivo de sistema "Venda cancelada"');

-- Como o banco (sem sessão): a venda e os 4 atendimentos dela.
select set_config('request.jwt.claims', '', true);
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
    full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id)
values ('5a390000-0000-4000-8000-0000000000c1', 'a3900000-0000-4000-8000-00000000000a',
    'f3900000-0000-4000-8000-0000000000a1', 'e3900000-0000-4000-8000-0000000000a2', 'package', 4,
    8000, 0, 8000, 2000, 'per_session', 'ce390000-0000-4000-8000-0000000000c1');
insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, sale_id, status, status_reason_id)
values
  -- futuro agendado: é o único que sai
  ('aa390000-0000-4000-8000-0000000000c1', 'a3900000-0000-4000-8000-00000000000a',
   'f3900000-0000-4000-8000-0000000000a1', 'e3900000-0000-4000-8000-0000000000a2',
   '39000000-0000-4000-8000-000000000002', now() + interval '3 days', 30, 'package',
   '5a390000-0000-4000-8000-0000000000c1', 'scheduled', null),
  -- passado ainda agendado (sem situação lançada): fica
  ('aa390000-0000-4000-8000-0000000000c2', 'a3900000-0000-4000-8000-00000000000a',
   'f3900000-0000-4000-8000-0000000000a1', 'e3900000-0000-4000-8000-0000000000a2',
   '39000000-0000-4000-8000-000000000002', now() - interval '3 days', 30, 'package',
   '5a390000-0000-4000-8000-0000000000c1', 'scheduled', null),
  -- realizado
  ('aa390000-0000-4000-8000-0000000000c3', 'a3900000-0000-4000-8000-00000000000a',
   'f3900000-0000-4000-8000-0000000000a1', 'e3900000-0000-4000-8000-0000000000a2',
   '39000000-0000-4000-8000-000000000002', now() - interval '2 days', 30, 'package',
   '5a390000-0000-4000-8000-0000000000c1', 'done', null),
  -- falta
  ('aa390000-0000-4000-8000-0000000000c4', 'a3900000-0000-4000-8000-00000000000a',
   'f3900000-0000-4000-8000-0000000000a1', 'e3900000-0000-4000-8000-0000000000a2',
   '39000000-0000-4000-8000-000000000002', now() - interval '1 day', 30, 'package',
   '5a390000-0000-4000-8000-0000000000c1', 'no_show',
   (select r.id from public.appointment_status_reasons r
     where r.organization_id = 'a3900000-0000-4000-8000-00000000000a' and r.label = 'Esqueceu'));

-- Recebimento pago em B (para o isolamento do financeiro, mais abaixo).
insert into public.finance_entries (id, organization_id, kind, description, amount_cents, due_date,
    category_id, patient_id, status, paid_at, paid_method)
select 'fe390000-0000-4000-8000-0000000000b1', 'b3900000-0000-4000-8000-00000000000b', 'income',
       'Recebido em B', 1000, '2030-03-04', c.id, 'f3900000-0000-4000-8000-0000000000b1', 'paid', now(),
       'cash'
  from public.finance_categories c
 where c.organization_id = 'b3900000-0000-4000-8000-00000000000b' and c.kind = 'income'
   and c.default_key = 'sales';

select pg_temp.act_as('1');
set local role authenticated;
select is(public.sale_future_appointments_count(pg_temp.a(), '5a390000-0000-4000-8000-0000000000c1'), 1,
  'I1: a janela conta só o atendimento futuro ainda agendado');
-- Outra clínica: não conta nem cancela.
select throws_like($$select public.sale_future_appointments_count(pg_temp.b(), pg_temp.sale_b())$$,
  '%forbidden%', 'I1: contagem com a clínica B: recusa');
select is(public.sale_future_appointments_count(pg_temp.a(), pg_temp.sale_b()), 0,
  'I1: venda de B pedida com a clínica A: zero');
select throws_like($$select public.cancel_sale(pg_temp.b(), pg_temp.sale_b(), null)$$,
  '%forbidden%', 'I1: cancelar com a clínica B: recusa');
select throws_like($$select public.cancel_sale(pg_temp.a(), pg_temp.sale_b(), null)$$,
  '%sale_not_found%', 'I1: venda de B cancelada com a clínica A: não existe');
-- O motivo de sistema não se escolhe à mão.
select throws_like(
  $$update public.appointments
       set status = 'cancelled',
           status_reason_id = (select r.id from public.appointment_status_reasons r
                                where r.organization_id = pg_temp.a() and r.system_key = 'sale_cancelled')
     where id = 'aa390000-0000-4000-8000-0000000000f1'$$,
  '%status_reason_invalid%', 'I1: "Venda cancelada" não se escolhe ao desmarcar à mão');
select lives_ok(
  $$select public.cancel_sale(pg_temp.a(), '5a390000-0000-4000-8000-0000000000c1', 'Desistiu')$$,
  'I1: cancelar a venda grava');
reset role;
select is(
  (select array_agg(a.status order by a.id) from public.appointments a
    where a.sale_id = '5a390000-0000-4000-8000-0000000000c1'),
  array['cancelled', 'scheduled', 'done', 'no_show'],
  'I1: só o futuro agendado vira desmarcado; passado, realizado e falta ficam');
select is(
  (select r.system_key from public.appointments a
     join public.appointment_status_reasons r on r.id = a.status_reason_id
    where a.id = 'aa390000-0000-4000-8000-0000000000c1'),
  'sale_cancelled', 'I1: com o motivo de sistema "Venda cancelada"');
select ok(
  (select s.cancelled_at is not null from public.sales s where s.id = '5a390000-0000-4000-8000-0000000000c1'),
  'I1: e a venda fica cancelada');
select ok(
  (select s.cancelled_at is null from public.sales s where s.id = pg_temp.sale_b()),
  'I1: a venda de B continua como estava');
-- Regra de sempre (1.19): a cobrança das sessões que aconteceram (realizada, falta) fica; as
-- outras pendentes da venda, inclusive a do atendimento desmarcado, somem.
select is(
  (select array_agg(e.appointment_id order by e.appointment_id) from public.finance_entries e
    where e.organization_id = pg_temp.a() and e.sale_id = '5a390000-0000-4000-8000-0000000000c1'
      and e.status = 'pending'),
  array['aa390000-0000-4000-8000-0000000000c3', 'aa390000-0000-4000-8000-0000000000c4']::uuid[],
  'I1: sobram só as cobranças pendentes do realizado e da falta');

-- ---------------------------------------------------------------------------
-- I2 (1.33 parte 2): a troca de profissional não existe mais (a regra do valor cheio fica no G1).
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
update public.services set sells_package = true where id = 'e3900000-0000-4000-8000-0000000000a1';
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
    full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id,
    professional_user_id)
values ('5a390000-0000-4000-8000-0000000000c2', 'a3900000-0000-4000-8000-00000000000a',
    'f3900000-0000-4000-8000-0000000000a1', 'e3900000-0000-4000-8000-0000000000a1', 'package', 2,
    10000, 1000, 9000, 4500, 'per_session', 'ce390000-0000-4000-8000-0000000000c2',
    '39000000-0000-4000-8000-000000000002');
select pg_temp.act_as('1');
set local role authenticated;
select throws_like(
  $$select public.change_sale_professional(pg_temp.a(), '5a390000-0000-4000-8000-0000000000c2',
      '39000000-0000-4000-8000-000000000004', 8000, 'Troca de profissional',
      (select s.updated_at from public.sales s where s.id = '5a390000-0000-4000-8000-0000000000c2'))$$,
  '%sale_not_bound%', 'I2: a troca de profissional é recusada (sale_not_bound)');
reset role;
select is(
  (select row(full_price_cents, discount_cents, total_cents)::text from public.sales
    where id = '5a390000-0000-4000-8000-0000000000c2'),
  row(10000::bigint, 1000::bigint, 9000::bigint)::text,
  'I2: os valores da venda ficam como estavam');

-- ---------------------------------------------------------------------------
-- I4 (coordenador): mudar as sessões leva o cheio na mesma proporção; o desconto é o que sobra.
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
    full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id)
values ('5a390000-0000-4000-8000-0000000000c3', 'a3900000-0000-4000-8000-00000000000a',
    'f3900000-0000-4000-8000-0000000000a1', 'e3900000-0000-4000-8000-0000000000a2', 'package', 6,
    600, 60, 540, 90, 'per_session', 'ce390000-0000-4000-8000-0000000000c3');
create function pg_temp.sale_i4() returns uuid language sql stable as $$
  select '5a390000-0000-4000-8000-0000000000c3'::uuid
$$;
grant execute on function pg_temp.sale_i4() to authenticated;
select pg_temp.act_as('1');
set local role authenticated;
select public.adjust_sale(pg_temp.a(), pg_temp.sale_i4(), null, 7, 'Uma sessão a mais',
  (select s.updated_at from public.sales s where s.id = pg_temp.sale_i4()));
reset role;
select is(
  (select row(quantity, full_price_cents, discount_cents, total_cents)::text from public.sales
    where id = pg_temp.sale_i4()),
  row(7, 700::bigint, 70::bigint, 630::bigint)::text,
  'I4: +1 sessão: cheio 700, desconto 70, total 630 (o desconto não zera)');
set local role authenticated;
select public.adjust_sale(pg_temp.a(), pg_temp.sale_i4(), null, 5, 'Duas sessões a menos',
  (select s.updated_at from public.sales s where s.id = pg_temp.sale_i4()));
reset role;
select is(
  (select row(quantity, full_price_cents, discount_cents, total_cents)::text from public.sales
    where id = pg_temp.sale_i4()),
  row(5, 500::bigint, 50::bigint, 450::bigint)::text,
  'I4: −2 sessões: cheio 500, desconto 50, total 450 (sem desconto falso)');
set local role authenticated;
select public.adjust_sale(pg_temp.a(), pg_temp.sale_i4(), 700, 6, 'Sessão a mais e valor novo',
  (select s.updated_at from public.sales s where s.id = pg_temp.sale_i4()));
reset role;
-- Cheio proporcional seria 600; o total de 700 passa dele e fica exato (1.33: não se corta mais; a última sessão leva a sobra).
select is(
  (select row(quantity, full_price_cents, discount_cents, total_cents)::text from public.sales
    where id = pg_temp.sale_i4()),
  row(6, 700::bigint, 0::bigint, 700::bigint)::text,
  'I4: sessões e total juntos, total acima do cheio proporcional: cheio = total, desconto 0');

-- ---------------------------------------------------------------------------
-- I3: isolamento entre clínicas do financeiro; funções de alcance sem grant para a sessão.
-- ---------------------------------------------------------------------------
select pg_temp.act_as('1');
set local role authenticated;
select throws_like(
  $$select * from public.finance_patient_labels(pg_temp.b(), array['f3900000-0000-4000-8000-0000000000b1'::uuid])$$,
  '%forbidden%', 'I3: finance_patient_labels com a clínica B: recusa');
select is_empty(
  $$select * from public.finance_patient_labels(pg_temp.a(), array['f3900000-0000-4000-8000-0000000000b1'::uuid])$$,
  'I3: paciente de B pedido com a clínica A: vazio');
select throws_like(
  $$select public.finance_receipt(pg_temp.b(), 'fe390000-0000-4000-8000-0000000000b1')$$,
  '%receipt_unavailable%', 'I3: recibo com a clínica B: recusa');
select throws_like(
  $$select public.finance_receipt(pg_temp.a(), 'fe390000-0000-4000-8000-0000000000b1')$$,
  '%receipt_unavailable%', 'I3: recibo de B pedido com a clínica A: recusa');
reset role;
select is(has_function_privilege('authenticated', 'app.patient_in_scope(uuid, uuid)', 'execute'),
  false, 'I3: a sessão não executa app.patient_in_scope (só as funções do dono)');
select is(has_function_privilege('authenticated', 'app.finance_patient_visible(uuid, uuid)', 'execute'),
  false, 'I3: nem app.finance_patient_visible');

-- ---------------------------------------------------------------------------
-- Correção 1 (revisão da I): a trava da agenda vale dentro de cancel_sale (tudo ou nada).
-- 7 cancela vendas, mas na agenda só muda a situação dos próprios atendimentos.
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
insert into auth.users (id, email, email_confirmed_at) values
  ('39000000-0000-4000-8000-000000000007', 'u7@teste390.local', now());
insert into public.roles (id, organization_id, name) values
  ('a3900000-0000-4000-8000-0000000000f7', 'a3900000-0000-4000-8000-00000000000a', 'Vendas, agenda só os meus');
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('a3900000-0000-4000-8000-0000000000f7', 'a3900000-0000-4000-8000-00000000000a', 'sales.view', null, null),
  ('a3900000-0000-4000-8000-0000000000f7', 'a3900000-0000-4000-8000-00000000000a', 'sales.cancel', null, null),
  ('a3900000-0000-4000-8000-0000000000f7', 'a3900000-0000-4000-8000-00000000000a', 'agenda.view', 'own', null),
  ('a3900000-0000-4000-8000-0000000000f7', 'a3900000-0000-4000-8000-00000000000a', 'agenda.change_status', 'own', 'free');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id) values
  ('a3900000-0000-4000-8000-00000000000a', '39000000-0000-4000-8000-000000000007', 'health_professional',
   'active', 'a3900000-0000-4000-8000-0000000000f7');
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity,
    full_price_cents, discount_cents, total_cents, unit_price_cents, payment_mode, client_request_id)
values ('5a390000-0000-4000-8000-0000000000c4', 'a3900000-0000-4000-8000-00000000000a',
    'f3900000-0000-4000-8000-0000000000a1', 'e3900000-0000-4000-8000-0000000000a2', 'package', 2,
    4000, 0, 4000, 2000, 'per_session', 'ce390000-0000-4000-8000-0000000000c4');
insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, sale_id)
values ('aa390000-0000-4000-8000-0000000000c5', 'a3900000-0000-4000-8000-00000000000a',
   'f3900000-0000-4000-8000-0000000000a1', 'e3900000-0000-4000-8000-0000000000a2',
   '39000000-0000-4000-8000-000000000002', now() + interval '5 days', 30, 'package',
   '5a390000-0000-4000-8000-0000000000c4');
select pg_temp.act_as('7');
set local role authenticated;
select throws_like(
  $$select public.cancel_sale(pg_temp.a(), '5a390000-0000-4000-8000-0000000000c4', 'Desistiu')$$,
  '%forbidden%', 'Correção 1: agenda "só os meus" e atendimento futuro de outro profissional: recusa');
reset role;
select ok(
  (select s.cancelled_at is null from public.sales s where s.id = '5a390000-0000-4000-8000-0000000000c4'),
  'Correção 1: a venda continua não cancelada');
select is(
  (select a.status from public.appointments a where a.id = 'aa390000-0000-4000-8000-0000000000c5'),
  'scheduled', 'Correção 1: e o atendimento continua agendado (tudo ou nada)');
-- sales.cancel sem sales.view não existe: o banco cobra a dependência (cancel_sale é definer e
-- não passa pela política de leitura da venda).
select throws_like(
  $$insert into public.role_permissions (role_id, organization_id, permission_key)
    values ('a3900000-0000-4000-8000-0000000000f6', 'a3900000-0000-4000-8000-00000000000a', 'sales.cancel')$$,
  '%permission_dependency%', 'Correção 1: perfil com sales.cancel sem sales.view é recusado pelo banco');

-- Correção 1 (M-4): clínica que já usa "Venda cancelada" e "Venda cancelada (sistema)" ganha o
-- motivo de sistema sem quebrar a semeadura.
select set_config('request.jwt.claims', '', true);
delete from public.appointment_status_reasons
 where organization_id = 'b3900000-0000-4000-8000-00000000000b' and system_key = 'sale_cancelled';
insert into public.appointment_status_reasons (organization_id, label, applies_cancelled) values
  ('b3900000-0000-4000-8000-00000000000b', 'Venda cancelada', true),
  ('b3900000-0000-4000-8000-00000000000b', 'Venda cancelada (sistema)', true);
select app.seed_org_appointment_status_reasons('b3900000-0000-4000-8000-00000000000b');
select is(
  (select r.label from public.appointment_status_reasons r
    where r.organization_id = 'b3900000-0000-4000-8000-00000000000b' and r.system_key = 'sale_cancelled'),
  'Venda cancelada (sistema 2)', 'Correção 1: nome em uso duas vezes: o de sistema vira "(sistema 2)"');

select * from finish();
rollback;
