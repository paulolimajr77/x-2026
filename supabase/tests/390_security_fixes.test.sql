-- Tarefa 1.32 PR 2: correções da auditoria de segurança de 07/12 no banco.
--  C: public.log_event deixa de ser chamável pela API; paciente tem de ser da clínica.
--  D: o convite não revela se o e-mail tem conta (só o servidor, como service_role, sabe).
--  I: preço do atendimento avulso vem do serviço; mudar só com agenda.price_override e justificativa.
--  J: 1ª parcela paga só com sales.first_paid; equipe sem team_view só vê nome e cor; valores de
--     ajuste da venda só com sales.finance_view.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(39);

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
select lives_ok($$select pg_temp.appt(5000)$$, 'preço de tabela sem a permissão: grava');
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
select pg_temp.act_as('2');
set local role authenticated;
select throws_like($$select pg_temp.sale('01', true)$$, '%forbidden_first_paid%',
  'sem a permissão: venda com a 1ª parcela paga é recusada');
select lives_ok($$select pg_temp.sale('02', false)$$, 'sem a permissão: venda normal grava');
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

select * from finish();
rollback;
