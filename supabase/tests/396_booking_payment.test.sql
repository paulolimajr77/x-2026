-- Tarefa 1.35: marcar só com pagamento confirmado (cheio ou sinal).
-- Cobre: a regra da clínica (org_settings.booking_payment_mode/percent/hold/forfeit, só quem tem
-- clinic_settings.hours_edit muda, registrada, validada), a marcação que nasce "Aguardando pagamento"
-- (pending_payment) e guarda o horário, o sinal e o restante (finance_entries.appointment_part),
-- receber o sinal ou o cheio confirma pelo banco, "Receber agora", a exceção
-- agenda.book_without_payment (só o Administrador de fábrica; justificativa 5 a 200; o banco grava
-- quem), pacote pago / por atendimento / sem nada recebido, cortesia, plano mensal, "Cobrança a
-- definir", Realizado e Falta recusados enquanto aguarda, a tela não grava Agendado sem pagamento,
-- a expiração (app.expire_payment_holds / public.expire_payment_holds_for), a perda do sinal
-- (late_cancel_forfeit) e o isolamento entre as clínicas A e B.
-- Nomes que o plano não fixa e este teste assume (ver o relatório do testador): chaves do JSON de
-- create_appointment "paid_now_method" (forma de pagamento) e "without_payment_note"; a exceção
-- sobre marcação já existente é um update de status + booked_without_payment_note na tabela.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste. O relógio é o do banco (now() fixa na transação).
begin;
select plan(152);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;
-- As vendas semeadas aqui são "vendas antigas" (sem pack); a regra do pack é do 392.
alter table public.sales disable trigger sales_check_pack;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a3960000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-396-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b3960000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-396-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-396-%';

insert into auth.users (id, email)
select ('39600000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste396.local'
  from unnest(array['01','02','03','04','05','06','07','08']) as n;

insert into public.roles (id, organization_id, name) values
  ('c3960000-0000-4000-8000-000000000003', 'a3960000-0000-4000-8000-00000000000a', 'Cria sem exceção'),
  ('c3960000-0000-4000-8000-000000000004', 'a3960000-0000-4000-8000-00000000000a', 'Só horários'),
  ('c3960000-0000-4000-8000-000000000006', 'a3960000-0000-4000-8000-00000000000a', 'Edita sem criar'),
  ('c3960000-0000-4000-8000-000000000007', 'a3960000-0000-4000-8000-00000000000a', 'Marca sem pagamento'),
  ('c3960000-0000-4000-8000-000000000008', 'a3960000-0000-4000-8000-00000000000a', 'Cria e muda situação');

-- A ordem importa: a dependência (depends_on) precisa estar no mesmo perfil.
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c3960000-0000-4000-8000-000000000003', 'a3960000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null),
  ('c3960000-0000-4000-8000-000000000003', 'a3960000-0000-4000-8000-00000000000a', 'agenda.create', 'team', null),
  ('c3960000-0000-4000-8000-000000000003', 'a3960000-0000-4000-8000-00000000000a', 'agenda.edit', 'team', null),
  ('c3960000-0000-4000-8000-000000000004', 'a3960000-0000-4000-8000-00000000000a', 'clinic_settings.hours_view', null, null),
  ('c3960000-0000-4000-8000-000000000004', 'a3960000-0000-4000-8000-00000000000a', 'clinic_settings.hours_edit', null, null),
  ('c3960000-0000-4000-8000-000000000006', 'a3960000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null),
  ('c3960000-0000-4000-8000-000000000006', 'a3960000-0000-4000-8000-00000000000a', 'agenda.edit', 'team', null),
  ('c3960000-0000-4000-8000-000000000007', 'a3960000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null),
  ('c3960000-0000-4000-8000-000000000007', 'a3960000-0000-4000-8000-00000000000a', 'agenda.create', 'team', null),
  ('c3960000-0000-4000-8000-000000000008', 'a3960000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null),
  ('c3960000-0000-4000-8000-000000000008', 'a3960000-0000-4000-8000-00000000000a', 'agenda.create', 'team', null),
  ('c3960000-0000-4000-8000-000000000008', 'a3960000-0000-4000-8000-00000000000a', 'agenda.edit', 'team', null),
  ('c3960000-0000-4000-8000-000000000008', 'a3960000-0000-4000-8000-00000000000a', 'agenda.change_status', 'team', 'free'),
  -- 1.43: quem manda preço precisa ver valores (finance.view); estes perfis testam a regra de pagamento
  -- ao marcar, não a visibilidade de valores.
  ('c3960000-0000-4000-8000-000000000003', 'a3960000-0000-4000-8000-00000000000a', 'finance.view', null, null),
  ('c3960000-0000-4000-8000-000000000007', 'a3960000-0000-4000-8000-00000000000a', 'finance.view', null, null),
  ('c3960000-0000-4000-8000-000000000008', 'a3960000-0000-4000-8000-00000000000a', 'finance.view', null, null);

-- A permissão nova entra à parte: sem ela no catálogo a chave estrangeira recusa, e o resto do
-- arquivo deve falhar por asserção (cada uma pelo comportamento que falta), não pela preparação.
do $perm$
begin
  insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
  values ('c3960000-0000-4000-8000-000000000007', 'a3960000-0000-4000-8000-00000000000a',
          'agenda.book_without_payment', null, null);
exception when foreign_key_violation then
  null;
end
$perm$;

-- 01 admin A; 02 profissional A (perfil de fábrica); 03 vê, cria e edita (sem a exceção); 04 só edita
-- horários; 05 admin B; 06 vê e edita, não cria; 07 cria e tem a exceção dada pelo administrador.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('39600000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3960000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'Administrador(a)'),
    ('a3960000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'Profissional'),
    ('a3960000-0000-4000-8000-00000000000a'::uuid, '03', 'administrative', 'Cria sem exceção'),
    ('a3960000-0000-4000-8000-00000000000a'::uuid, '04', 'administrative', 'Só horários'),
    ('b3960000-0000-4000-8000-00000000000b'::uuid, '05', 'health_professional', 'Administrador(a)'),
    ('a3960000-0000-4000-8000-00000000000a'::uuid, '06', 'administrative', 'Edita sem criar'),
    ('a3960000-0000-4000-8000-00000000000a'::uuid, '07', 'administrative', 'Marca sem pagamento'),
    ('a3960000-0000-4000-8000-00000000000a'::uuid, '08', 'administrative', 'Cria e muda situação')
  ) as v(org, n, kind, role_name);

insert into public.patients (id, organization_id, full_name) values
  ('f3960000-0000-4000-8000-0000000000a1', 'a3960000-0000-4000-8000-00000000000a', 'Ana Alves'),
  ('f3960000-0000-4000-8000-0000000000a2', 'a3960000-0000-4000-8000-00000000000a', 'Bia Alves'),
  ('f3960000-0000-4000-8000-0000000000a3', 'a3960000-0000-4000-8000-00000000000a', 'Cris Alves'),
  ('f3960000-0000-4000-8000-0000000000a4', 'a3960000-0000-4000-8000-00000000000a', 'Davi Alves'),
  ('f3960000-0000-4000-8000-0000000000a5', 'a3960000-0000-4000-8000-00000000000a', 'Eva Alves'),
  ('f3960000-0000-4000-8000-0000000000a6', 'a3960000-0000-4000-8000-00000000000a', 'Fábio Alves'),
  ('f3960000-0000-4000-8000-0000000000b1', 'b3960000-0000-4000-8000-00000000000b', 'Bruno de B');

-- a1 Fisioterapia (avulso 60,00 €, pacote, plano); a3 só pacote (para "Cobrança a definir"); b1 de B.
insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents, plan_sessions_per_week) values
  ('e3960000-0000-4000-8000-0000000000a1', 'a3960000-0000-4000-8000-00000000000a', 'Fisioterapia', 60,
   true, true, true, 6000, 2),
  ('e3960000-0000-4000-8000-0000000000a3', 'a3960000-0000-4000-8000-00000000000a', 'Só pacote', 60,
   false, true, false, null, null),
  ('e3960000-0000-4000-8000-0000000000b1', 'b3960000-0000-4000-8000-00000000000b', 'Serviço de B', 60,
   true, false, false, 4000, null);

-- Salas de 1 vaga: a1 e a3 (A), b1 (B).
insert into public.rooms (id, organization_id, name, capacity) values
  ('d3960000-0000-4000-8000-0000000000a1', 'a3960000-0000-4000-8000-00000000000a', 'Sala 1', 1),
  ('d3960000-0000-4000-8000-0000000000a3', 'a3960000-0000-4000-8000-00000000000a', 'Sala 3', 1),
  ('d3960000-0000-4000-8000-0000000000b1', 'b3960000-0000-4000-8000-00000000000b', 'Sala de B', 1);

-- Vendas. c1 pacote de 3 por atendimento (a6); c2 pacote à vista JÁ PAGO (a2); c3 pacote à vista
-- SEM nada recebido (a3); c4 pacote parcelado com a 1.ª parcela paga (a4); c5 plano mensal (a5).
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity, plan_months,
    period_start, period_end, full_price_cents, discount_cents, total_cents, unit_price_cents,
    payment_mode, payment_method, sold_on, client_request_id) values
  ('5a396000-0000-4000-8000-0000000000c1', 'a3960000-0000-4000-8000-00000000000a', 'f3960000-0000-4000-8000-0000000000a6',
   'e3960000-0000-4000-8000-0000000000a1', 'package', 3, null, null, null, 6000, 0, 6000, 2000,
   'per_session', null, current_date, gen_random_uuid()),
  ('5a396000-0000-4000-8000-0000000000c2', 'a3960000-0000-4000-8000-00000000000a', 'f3960000-0000-4000-8000-0000000000a2',
   'e3960000-0000-4000-8000-0000000000a1', 'package', 2, null, null, null, 4000, 0, 4000, 2000,
   'upfront', 'mbway', current_date, gen_random_uuid()),
  ('5a396000-0000-4000-8000-0000000000c3', 'a3960000-0000-4000-8000-00000000000a', 'f3960000-0000-4000-8000-0000000000a3',
   'e3960000-0000-4000-8000-0000000000a1', 'package', 2, null, null, null, 4000, 0, 4000, 2000,
   'upfront', 'mbway', current_date, gen_random_uuid()),
  ('5a396000-0000-4000-8000-0000000000c4', 'a3960000-0000-4000-8000-00000000000a', 'f3960000-0000-4000-8000-0000000000a4',
   'e3960000-0000-4000-8000-0000000000a1', 'package', 2, null, null, null, 4000, 0, 4000, 2000,
   'installments', 'mbway', current_date, gen_random_uuid()),
  ('5a396000-0000-4000-8000-0000000000c5', 'a3960000-0000-4000-8000-00000000000a', 'f3960000-0000-4000-8000-0000000000a5',
   'e3960000-0000-4000-8000-0000000000a1', 'plan', 8, 1, current_date - 10, current_date + 20, 8000, 0, 8000, 1000,
   'upfront', null, current_date, gen_random_uuid());

-- Lançamentos das vendas: c2 pago; c3 pendente (id fixo, para receber depois); c4 uma paga e uma pendente.
insert into public.finance_entries (id, organization_id, kind, description, amount_cents, due_date,
    category_id, status, paid_at, paid_method, patient_id, sale_id)
select v.id, 'a3960000-0000-4000-8000-00000000000a', 'income', 'Venda ' || v.label, v.amount, current_date,
       c.id, v.status, case when v.status = 'paid' then now() end,
       case when v.status = 'paid' then 'mbway' end, v.patient, v.sale
  from public.finance_categories c,
       (values
         ('ee396000-0000-4000-8000-000000000002'::uuid, 'c2', 4000, 'paid',
          'f3960000-0000-4000-8000-0000000000a2'::uuid, '5a396000-0000-4000-8000-0000000000c2'::uuid),
         ('ee396000-0000-4000-8000-000000000003'::uuid, 'c3', 4000, 'pending',
          'f3960000-0000-4000-8000-0000000000a3'::uuid, '5a396000-0000-4000-8000-0000000000c3'::uuid),
         ('ee396000-0000-4000-8000-000000000004'::uuid, 'c4 1/2', 2000, 'paid',
          'f3960000-0000-4000-8000-0000000000a4'::uuid, '5a396000-0000-4000-8000-0000000000c4'::uuid),
         ('ee396000-0000-4000-8000-000000000005'::uuid, 'c4 2/2', 2000, 'pending',
          'f3960000-0000-4000-8000-0000000000a4'::uuid, '5a396000-0000-4000-8000-0000000000c4'::uuid)
       ) as v(id, label, amount, status, patient, sale)
 where c.organization_id = 'a3960000-0000-4000-8000-00000000000a' and c.kind = 'income' and c.default_key = 'sales';

-- ---------------------------------------------------------------------------
-- Ajudantes (molde: 394). Tudo que toca coluna ou função nova vai por texto dinâmico, para a
-- falta do comportamento aparecer como asserção vermelha e não como erro na preparação.
-- ---------------------------------------------------------------------------
create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '39600000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;

create function pg_temp.id(p text) returns uuid language sql immutable as $$
  select ('aa396000-0000-4000-8000-' || substr(md5('396' || p), 1, 12))::uuid
$$;

create function pg_temp.org(p text) returns uuid language sql immutable as $$
  select (p || '3960000-0000-4000-8000-00000000000' || p)::uuid
$$;

-- Motivo da lista da clínica, pelo texto (definer: a RLS esconde a lista de quem não vê).
create function pg_temp.reason(p_label text, p_org text default 'a') returns uuid
language sql security definer as $$
  select id from public.appointment_status_reasons
   where organization_id = pg_temp.org(p_org) and label = p_label
$$;

-- Lê uma consulta de um valor só como texto; o erro volta como 'ERR <sqlstate> <mensagem>'.
create function pg_temp.q(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  execute p_sql into v;
  return coalesce(v, 'NULL');
exception when others then
  return 'ERR ' || sqlstate || ' ' || sqlerrm;
end $$;

-- Roda um comando e devolve 'ok' ou o sqlstate do erro.
create function pg_temp.code(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end $$;

-- Coluna do atendimento pelo pedido (client_request_id derivado da chave); 'NULL' se não existe.
create function pg_temp.col(p text, p_col text) returns text language sql as $$
  select pg_temp.q(format('select %I::text from public.appointments where client_request_id = %L',
    p_col, pg_temp.id(p)))
$$;

create function pg_temp.has_row(p text) returns text language sql as $$
  select pg_temp.q(format('select count(*)::text from public.appointments where client_request_id = %L',
    pg_temp.id(p)))
$$;

-- Lançamentos do atendimento: "parte:valor:situação" por parte (sinal, restante, cheio); vazio = nenhum.
create function pg_temp.charge(p text) returns text language sql as $$
  select pg_temp.q(format($f$
    select coalesce(string_agg(e.appointment_part || ':' || e.amount_cents || ':' || e.status, ';'
             order by case e.appointment_part when 'deposit' then 0 when 'balance' then 1 else 2 end), '')
      from public.finance_entries e join public.appointments a on a.id = e.appointment_id
     where a.client_request_id = %L $f$, pg_temp.id(p)))
$$;

-- Motivo de sistema da situação Desmarcado, pela chave.
create function pg_temp.reason_key(p text) returns text language sql as $$
  select pg_temp.q(format($f$
    select r.system_key from public.appointment_status_reasons r
      join public.appointments a on a.status_reason_id = r.id
     where a.client_request_id = %L $f$, pg_temp.id(p)))
$$;

-- Marcar pelo Agendar (create_appointment, como a ação de servidor faz). A situação inicial nunca
-- vai no JSON, salvo no teste de "a tela não decide". Sem p_room, sem sala.
create function pg_temp.book_sql(
  p_key text, p_hours numeric, p_extra jsonb default '{}', p_org text default 'a',
  p_patient text default 'a1', p_service text default 'a1', p_kind text default 'single',
  p_sale text default null, p_room text default null, p_pro text default '02')
returns text language sql as $$
  select format('select public.create_appointment(%L, %L::jsonb)', pg_temp.org(p_org),
    (jsonb_strip_nulls(jsonb_build_object(
      'client_request_id', pg_temp.id(p_key),
      'patient_id', ('f3960000-0000-4000-8000-0000000000' || p_patient)::uuid,
      'service_id', ('e3960000-0000-4000-8000-0000000000' || p_service)::uuid,
      'room_id', case when p_room is not null then ('d3960000-0000-4000-8000-0000000000' || p_room)::uuid end,
      'professional_user_id', ('39600000-0000-4000-8000-0000000000' || p_pro)::uuid,
      'starts_at', now() + make_interval(mins => round(p_hours * 60)::integer),
      'duration_min', 60,
      'charge_kind', p_kind,
      'price_cents', case when p_kind = 'single' then case p_service when 'b1' then 4000 else 6000 end end,
      'price_note', case when p_kind = 'single' then 'Teste de preço' end,
      'sale_id', case when p_sale is not null then ('5a396000-0000-4000-8000-0000000000' || p_sale)::uuid end
    )) || p_extra)::text)
$$;

-- Gravar direto na tabela, como uma tela mal feita (sem passar pela função).
create function pg_temp.ins_sql(p_key text, p_hours numeric, p_status text) returns text language sql as $$
  select format($f$ insert into public.appointments (id, organization_id, client_request_id, patient_id,
      service_id, professional_user_id, starts_at, duration_min, status, charge_kind, price_cents, price_note)
    values (gen_random_uuid(), %L, %L, 'f3960000-0000-4000-8000-0000000000a1',
      'e3960000-0000-4000-8000-0000000000a1', '39600000-0000-4000-8000-000000000002',
      now() + make_interval(mins => %s), 60, %L, 'single', 6000, 'Teste de preço') $f$,
    pg_temp.org('a'), pg_temp.id(p_key), round(p_hours * 60)::integer, p_status)
$$;

create function pg_temp.upd_sql(p_key text, p_set text) returns text language sql as $$
  select format('update public.appointments set %s where client_request_id = %L', p_set, pg_temp.id(p_key))
$$;

-- Configurar a regra da clínica: devolve 'ok' ou o sqlstate.
create function pg_temp.mode(p_mode text, p_pct integer, p_hold integer, p_forfeit text,
    p_org text default 'a') returns text language sql as $$
  select pg_temp.code(format('select public.set_booking_payment(%L, %L, %s, %s, %L)',
    pg_temp.org(p_org), p_mode, coalesce(p_pct::text, 'null'), p_hold, p_forfeit))
$$;

-- Receber uma parte do atendimento (sinal, restante ou cheio) pela função do Financeiro.
create function pg_temp.pay(p_key text, p_part text, p_org text default 'a') returns text language sql as $$
  select pg_temp.code(format($f$ select public.mark_entry_paid(%L,
      (select e.id from public.finance_entries e join public.appointments a on a.id = e.appointment_id
        where a.client_request_id = %L and e.appointment_part = %L), now(), 'mbway') $f$,
    pg_temp.org(p_org), pg_temp.id(p_key), p_part))
$$;

-- Desmarcar pela tabela, como a tela faz.
create function pg_temp.cancel_sql(p_key text, p_by text) returns text language sql as $$
  select format('update public.appointments set status = ''cancelled'', status_reason_id = %L, cancel_requested_by = %L where client_request_id = %L',
    pg_temp.reason('Outro'), p_by, pg_temp.id(p_key))
$$;

grant execute on function pg_temp.act_as(text), pg_temp.id(text), pg_temp.org(text),
  pg_temp.reason(text, text), pg_temp.q(text), pg_temp.code(text), pg_temp.col(text, text),
  pg_temp.has_row(text), pg_temp.charge(text), pg_temp.reason_key(text),
  pg_temp.book_sql(text, numeric, jsonb, text, text, text, text, text, text, text),
  pg_temp.ins_sql(text, numeric, text), pg_temp.upd_sql(text, text),
  pg_temp.mode(text, integer, integer, text, text), pg_temp.pay(text, text, text),
  pg_temp.cancel_sql(text, text)
  to authenticated;

-- ===========================================================================
-- Estrutura (como postgres)
-- ===========================================================================
select has_column('public', 'org_settings', 'booking_payment_mode', 'org_settings.booking_payment_mode existe');
select has_column('public', 'org_settings', 'booking_deposit_percent', 'org_settings.booking_deposit_percent existe');
select has_column('public', 'org_settings', 'booking_hold_minutes', 'org_settings.booking_hold_minutes existe');
select has_column('public', 'org_settings', 'late_cancel_forfeit', 'org_settings.late_cancel_forfeit existe');
select has_column('public', 'appointments', 'payment_hold_until', 'appointments.payment_hold_until existe');
select has_column('public', 'appointments', 'booked_without_payment_note', 'appointments.booked_without_payment_note existe');
select has_column('public', 'appointments', 'booked_without_payment_by', 'appointments.booked_without_payment_by existe');
select has_column('public', 'finance_entries', 'appointment_part', 'finance_entries.appointment_part existe');
select is(
  pg_temp.q($$ select booking_payment_mode || '|' || booking_hold_minutes || '|' || late_cancel_forfeit
                 from public.org_settings where organization_id = 'a3960000-0000-4000-8000-00000000000a' $$),
  'off|120|full', 'de fábrica: regra desligada, espera de 2 h, perde a consulta inteira');
select is(
  pg_temp.q($$ select count(*)::text from pg_constraint
                where conrelid = 'public.appointments'::regclass and contype = 'c'
                  and pg_get_constraintdef(oid) like '%pending_payment%' $$),
  '1', 'a situação Aguardando pagamento (pending_payment) entra no check de situação');
select ok(
  coalesce((select count(*) = 2
                   and bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE')
                                and not has_function_privilege('anon', p.oid, 'EXECUTE'))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('set_booking_payment', 'expire_payment_holds_for')), false),
  'set_booking_payment e expire_payment_holds_for: GRANT só a authenticated');
select ok(
  coalesce((select count(*) = 1
                   and bool_and(has_function_privilege('service_role', p.oid, 'EXECUTE')
                                and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
                                and not has_function_privilege('anon', p.oid, 'EXECUTE'))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' and p.proname = 'expire_payment_holds'), false),
  'app.expire_payment_holds: só o service_role executa (o cron), nunca a API');
select is(
  (select c.area || '|' || c.depends_on::text || '|' || c.has_scope::text || '|' || c.restricted::text
     from public.permission_catalog c where c.key = 'agenda.book_without_payment'),
  'agenda|{agenda.create}|false|false',
  'catálogo: agenda.book_without_payment (área agenda, depende de agenda.create, sem alcance, não restrita)');
select is(
  (select count(*)::int from public.role_permissions rp
     join public.roles r on r.id = rp.role_id and r.organization_id = rp.organization_id
    where rp.permission_key = 'agenda.book_without_payment' and not r.is_protected
      and r.organization_id = 'a3960000-0000-4000-8000-00000000000a'
      and r.name <> 'Marca sem pagamento'),
  0, 'perfis de fábrica da clínica nova nascem sem a exceção (só o Administrador)');
-- O perfil protegido (Administrador) não tem linhas em role_permissions: has_permission o trata como tudo (asserção abaixo).
select is(
  (select count(*)::int from public.appointment_status_reasons r
    where r.system_key = 'payment_expired'
      and r.organization_id in ('a3960000-0000-4000-8000-00000000000a', 'b3960000-0000-4000-8000-00000000000b')),
  2, 'o motivo de sistema "Pagamento não confirmado a tempo" (payment_expired) existe em cada clínica');

-- ===========================================================================
-- Como pessoas da clínica A. De fábrica: desligado, marca direto como hoje.
-- ===========================================================================
set local role authenticated;
select pg_temp.act_as('01');

select is(app.has_permission(pg_temp.org('a'), 'agenda.book_without_payment'), true,
  'o Administrador tem agenda.book_without_payment');
select pg_temp.act_as('02');
select is(app.has_permission(pg_temp.org('a'), 'agenda.book_without_payment'), false,
  'o Profissional de fábrica não tem agenda.book_without_payment');
select pg_temp.act_as('01');

select lives_ok(pg_temp.book_sql('off1', 100), 'regra desligada: marca como hoje');
select is(pg_temp.col('off1', 'status') || ',' || pg_temp.col('off1', 'payment_hold_until'), 'scheduled,NULL',
  'desligada: nasce Agendado, sem espera');
select is(pg_temp.charge('off1'), 'full:6000:pending', 'desligada: um lançamento de 60,00 € pendente, como hoje');

-- ---------------------------------------------------------------------------
-- A regra da clínica: quem muda, validação, registro
-- ---------------------------------------------------------------------------
select pg_temp.act_as('02');
select is(pg_temp.mode('deposit', 30, 120, 'full'), '42501', 'profissional (sem hours_edit) não muda a regra');
select pg_temp.act_as('03');
select is(pg_temp.mode('deposit', 30, 120, 'full'), '42501', 'quem cria e edita a agenda, sem hours_edit, não muda a regra');
select pg_temp.act_as('04');
select is(pg_temp.mode('deposit', 30, 120, 'full'), 'ok', 'só clinic_settings.hours_edit basta para mudar a regra');
select is(pg_temp.q($$ select booking_payment_mode || '|' || booking_deposit_percent || '|' || booking_hold_minutes
   from public.org_settings where organization_id = 'a3960000-0000-4000-8000-00000000000a' $$),
  'deposit|30|120', 'a regra ficou em Sinal 30%, 2 h');
select ok(pg_temp.mode('deposit', 0, 120, 'full') in ('22023', '23514'), 'sinal de 0% é recusado');
select ok(pg_temp.mode('deposit', 101, 120, 'full') in ('22023', '23514'), 'sinal de 101% é recusado');
select ok(pg_temp.mode('deposit', null, 120, 'full') in ('22023', '23514'), 'sinal sem a porcentagem é recusado');
select ok(pg_temp.mode('full', null, 14, 'full') in ('22023', '23514'), 'espera de 14 min (abaixo de 15) é recusada');
select ok(pg_temp.mode('full', null, 4321, 'full') in ('22023', '23514'), 'espera acima de 72 h é recusada');
select ok(pg_temp.mode('xyz', null, 120, 'full') in ('22023', '23514'), 'modo inventado é recusado');
select ok(pg_temp.mode('deposit', 30, 120, 'xyz') in ('22023', '23514'), 'perda inventada é recusada');
select is(pg_temp.mode('full', null, 15, 'full'), 'ok', 'Cheio, espera de 15 min (o mínimo) é aceito');
select is(pg_temp.mode('full', null, 4320, 'full'), 'ok', 'espera de 72 h (o máximo) é aceita');
select is(pg_temp.q($$ select booking_payment_mode || '|' || booking_hold_minutes
   from public.org_settings where organization_id = 'a3960000-0000-4000-8000-00000000000a' $$),
  'full|4320', 'os valores recusados não mudaram nada');

-- ---------------------------------------------------------------------------
-- Cheio: um lançamento só, de 60,00 €
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01');
select is(pg_temp.mode('full', null, 120, 'full'), 'ok', 'o administrador liga o Pagamento cheio, 2 h');
select lives_ok(pg_temp.book_sql('fu1', 101), 'avulsa de 60,00 € com o Pagamento cheio');
select is(pg_temp.col('fu1', 'status'), 'pending_payment', 'cheio: nasce Aguardando pagamento');
select is(pg_temp.charge('fu1'), 'full:6000:pending', 'cheio: um lançamento só, de 60,00 € (sem sinal nem restante)');
select is(pg_temp.pay('fu1', 'full'), 'ok', 'receber o valor cheio');
select is(pg_temp.col('fu1', 'status'), 'scheduled', 'recebido o cheio: vira Agendado');
select lives_ok(pg_temp.book_sql('fu2', 102, '{"paid_now_method":"mbway"}'), 'cheio com "Receber agora"');
select is(pg_temp.col('fu2', 'status') || ',' || pg_temp.charge('fu2'), 'scheduled,full:6000:paid',
  'cheio + Receber agora: nasce Agendado com os 60,00 € recebidos');

-- ---------------------------------------------------------------------------
-- Sinal de 30%: 18,00 € e 42,00 €
-- ---------------------------------------------------------------------------
select is(pg_temp.mode('deposit', 30, 120, 'full'), 'ok', 'o administrador liga o Sinal 30%, 2 h');
select lives_ok(pg_temp.book_sql('d1', 110, '{}', 'a', 'a1', 'a1', 'single', null, 'a1'),
  'avulsa de 60,00 € com Sinal 30% (sala 1)');
select is(pg_temp.col('d1', 'status'), 'pending_payment', 'sinal: nasce Aguardando pagamento');
select is(pg_temp.col('d1', 'payment_hold_until') = (now() + interval '120 minutes')::text, true,
  'o horário fica guardado por 120 min a partir de agora');
select is(pg_temp.charge('d1'), 'deposit:1800:pending;balance:4200:pending',
  'sinal de 18,00 € e restante de 42,00 €, os dois pendentes');
select is(
  pg_temp.q($$ select (e.due_date = (a.starts_at at time zone 'Europe/Lisbon')::date)::text
                 from public.finance_entries e join public.appointments a on a.id = e.appointment_id
                where a.client_request_id = $$ || quote_literal(pg_temp.id('d1')) || $$ and e.appointment_part = 'balance' $$),
  'true', 'o restante vence no dia da consulta (no fuso da clínica)');
select throws_ok(pg_temp.book_sql('d1b', 110, '{}', 'a', 'a2', 'a1', 'single', null, 'a1'),
  '23514', 'room_full', 'a pré-marcação guarda a vaga: outra marcação no mesmo horário e sala é recusada');

-- A tela não decide a situação: mandar scheduled no JSON, gravar direto, ou promover sem pagar.
select ok(
  pg_temp.code(pg_temp.book_sql('sab1', 111, '{"status":"scheduled"}')) <> 'ok'
    or pg_temp.col('sab1', 'status') = 'pending_payment',
  'mandar status = scheduled no JSON não faz a marcação nascer Agendada sem pagamento');
select pg_temp.act_as('03');
select isnt(pg_temp.code(pg_temp.ins_sql('sab2', 112, 'scheduled')), 'ok',
  'gravar Agendado direto na tabela, com a regra ligada e sem pagamento, é recusado');
select is(pg_temp.has_row('sab2'), '0', 'e a marcação direta recusada não existe');
-- Contornar por outra situação (perfil 08: cria e muda a situação, sem a exceção): gravar Realizado
-- (futuro ou passado) e voltar a Agendado.
select pg_temp.act_as('08');
select ok(
  pg_temp.code(pg_temp.ins_sql('sab3', 113, 'done')) <> 'ok' or pg_temp.col('sab3', 'status') <> 'done',
  'gravar Realizado numa hora futura, sem pagamento, não guarda o horário como Realizado');
select lives_ok(pg_temp.ins_sql('sab4', -5, 'done'), 'registrar um Realizado passado segue permitido');
select isnt(pg_temp.code(pg_temp.upd_sql('sab4', 'status = ''scheduled''')), 'ok',
  'voltar um Realizado a Agendado, sem pagamento, é recusado (a regra não tem atalho por Realizado)');
select is(pg_temp.col('sab4', 'status'), 'done', 'o Realizado continua Realizado');
-- Com o prazo da 1.34 desligado (0), mover um Realizado para o futuro também não guarda horário sem pagar.
select pg_temp.act_as('01');
select lives_ok(format('select public.set_cancel_deadline(%L, 0)', pg_temp.org('a')), 'prazo da 1.34 desligado para o teste');
select pg_temp.act_as('08');
select isnt(pg_temp.code(pg_temp.upd_sql('sab4', 'starts_at = now() + interval ''300 hours''')), 'ok',
  'mover um Realizado para o futuro, sem pagamento, é recusado mesmo com o prazo da 1.34 desligado');
-- Outros dois caminhos do mesmo furo (revisão de segurança automática): trocar a situação e a hora juntas, e
-- esticar a duração até o futuro.
select isnt(pg_temp.code(pg_temp.upd_sql('sab4',
    format('status = ''no_show'', status_reason_id = %L, starts_at = now() + interval ''300 hours''', pg_temp.reason('Outro')))), 'ok',
  'trocar Realizado por Falta e mover para o futuro, sem pagamento, é recusado');
select isnt(pg_temp.code(pg_temp.upd_sql('sab4', 'duration_min = 480')), 'ok',
  'esticar um Realizado sem pagamento até o futuro (duração) é recusado');
select pg_temp.act_as('01');
select lives_ok(format('select public.set_cancel_deadline(%L, 24)', pg_temp.org('a')), 'prazo da 1.34 volta a 24');
select pg_temp.act_as('03');
select isnt(pg_temp.code(pg_temp.upd_sql('d1', 'status = ''scheduled''')), 'ok',
  'promover Aguardando pagamento a Agendado pela tabela, sem pagar, é recusado (quem edita)');
select is(pg_temp.col('d1', 'status'), 'pending_payment', 'a marcação continua Aguardando pagamento');
select pg_temp.act_as('01');
select isnt(pg_temp.code(pg_temp.upd_sql('d1', 'status = ''scheduled''')), 'ok',
  'nem o Administrador promove pela tabela sem a justificativa da exceção');
select is(pg_temp.col('d1', 'status'), 'pending_payment', 'a marcação continua Aguardando pagamento (administrador)');

-- Realizado e Falta a partir de Aguardando pagamento
select throws_ok(pg_temp.upd_sql('d1', 'status = ''done'''), '23514', 'payment_pending',
  'Aguardando pagamento não vira Realizado');
select throws_ok(pg_temp.upd_sql('d1', format('status = ''no_show'', status_reason_id = %L', pg_temp.reason('Outro'))),
  '23514', 'payment_pending',
  'Aguardando pagamento não vira Falta');

-- Receber o sinal confirma pelo banco
select is(pg_temp.pay('d1', 'deposit'), 'ok', 'receber o sinal de 18,00 €');
select is(pg_temp.col('d1', 'status'), 'scheduled', 'recebido o sinal: vira Agendado');
select is(pg_temp.charge('d1'), 'deposit:1800:paid;balance:4200:pending',
  'o sinal fica recebido e o restante de 42,00 € continua pendente');

-- Receber agora
select lives_ok(pg_temp.book_sql('d2', 120, '{"paid_now_method":"mbway"}'), 'Sinal 30% com "Receber agora"');
select is(pg_temp.col('d2', 'status') || ',' || pg_temp.charge('d2'),
  'scheduled,deposit:1800:paid;balance:4200:pending',
  'Receber agora: nasce Agendado com o sinal de 18,00 € recebido e o restante pendente');
select isnt(pg_temp.code(pg_temp.book_sql('d3', 121, '{"paid_now_method":"forma-inventada"}')), 'ok',
  'forma de pagamento inventada em "Receber agora" é recusada');
select is(pg_temp.has_row('d3'), '0', 'e a marcação recusada não ficou gravada');

-- ---------------------------------------------------------------------------
-- A exceção "Marcar sem pagamento"
-- ---------------------------------------------------------------------------
select pg_temp.act_as('03');
select throws_ok(pg_temp.book_sql('x1', 130, '{"without_payment_note":"Paciente da casa"}'),
  '42501', 'not_allowed', 'quem cria mas não tem a exceção não marca sem pagamento');
select is(pg_temp.has_row('x1'), '0', 'a exceção recusada não gravou marcação');
select lives_ok(pg_temp.book_sql('x1b', 131), 'o mesmo perfil marca normalmente: nasce pré-marcação');
select is(pg_temp.col('x1b', 'status'), 'pending_payment', 'e fica Aguardando pagamento');

-- 06 lê a linha (vê a agenda) e edita, mas não tem a exceção: não confirma sem pagamento.
select pg_temp.act_as('06');
select is(pg_temp.col('x1b', 'status'), 'pending_payment', 'o perfil que edita e não cria lê a pré-marcação');
select isnt(
  pg_temp.code(pg_temp.upd_sql('x1b', 'status = ''scheduled'', booked_without_payment_note = ''Paciente da casa''')),
  'ok', 'perfil sem agenda.book_without_payment não confirma sem pagamento');
select is(pg_temp.col('x1b', 'status'), 'pending_payment', 'a pré-marcação continua Aguardando pagamento (perfil sem a exceção)');
select pg_temp.act_as('03');
select isnt(
  pg_temp.code(pg_temp.upd_sql('x1b', 'status = ''scheduled'', booked_without_payment_note = ''Paciente da casa''')),
  'ok', 'perfil que cria e edita, sem a exceção, também não confirma sem pagamento');

-- Administrador: com justificativa, marca direto e o banco grava quem.
select pg_temp.act_as('01');
select lives_ok(pg_temp.book_sql('x2', 132, '{"without_payment_note":"Paciente da casa, paga na saída"}'),
  'o Administrador marca sem pagamento, com justificativa');
select is(pg_temp.col('x2', 'status'), 'scheduled', 'com a exceção: nasce Agendado');
select is(pg_temp.col('x2', 'booked_without_payment_by'), '39600000-0000-4000-8000-000000000001',
  'o banco grava quem usou a exceção');
select is(pg_temp.col('x2', 'booked_without_payment_note'), 'Paciente da casa, paga na saída',
  'a justificativa fica guardada');
select ok(
  pg_temp.code(pg_temp.book_sql('x3', 133, '{"without_payment_note":"abc"}')) in ('22023', '23514'),
  'justificativa com menos de 5 caracteres é recusada');
select ok(
  pg_temp.code(pg_temp.book_sql('x4', 134, jsonb_build_object('without_payment_note', repeat('a', 201)))) in ('22023', '23514'),
  'justificativa com mais de 200 caracteres é recusada');
select is(pg_temp.has_row('x3') || pg_temp.has_row('x4'), '00', 'as justificativas recusadas não gravaram marcação');
select ok(
  pg_temp.code(pg_temp.book_sql('x5', 135, '{"without_payment_note":"Paciente da casa","booked_without_payment_by":"39600000-0000-4000-8000-000000000003"}')) <> 'ok'
    or pg_temp.col('x5', 'booked_without_payment_by') = '39600000-0000-4000-8000-000000000001',
  'o autor da exceção nunca vem da tela: ou recusa, ou grava o usuário logado');
-- Confirmar uma pré-marcação existente sem pagamento (Administrador).
select lives_ok(pg_temp.book_sql('x6', 136), 'nova pré-marcação para confirmar sem pagamento');
select lives_ok(
  pg_temp.upd_sql('x6', 'status = ''scheduled'', booked_without_payment_note = ''Pago em dinheiro na recepção'''),
  'o Administrador confirma a pré-marcação sem pagamento, com justificativa');
select is(pg_temp.col('x6', 'status') || ',' || pg_temp.col('x6', 'booked_without_payment_by'),
  'scheduled,39600000-0000-4000-8000-000000000001', 'confirmada: Agendado e o banco grava quem');
-- Perfil comum com a exceção dada pelo administrador.
select pg_temp.act_as('07');
select is(app.has_permission(pg_temp.org('a'), 'agenda.book_without_payment'), true,
  'o administrador pode dar a exceção a outros perfis');
select lives_ok(pg_temp.book_sql('x7', 137, '{"without_payment_note":"Autorizado pela gerência"}'),
  'perfil com a exceção marca sem pagamento');
select is(pg_temp.col('x7', 'booked_without_payment_by'), '39600000-0000-4000-8000-000000000007',
  'quem usou a exceção é quem estava logado');

-- ---------------------------------------------------------------------------
-- Cortesia, plano mensal, "Cobrança a definir"
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01');
select lives_ok(pg_temp.book_sql('co1', 140, '{}', 'a', 'a1', 'a1', 'courtesy'), 'cortesia com a regra ligada');
select is(pg_temp.col('co1', 'status') || ',' || pg_temp.charge('co1'), 'scheduled,',
  'cortesia marca direto (nada a pagar) e não gera cobrança');
select lives_ok(pg_temp.book_sql('pl1', 141, '{}', 'a', 'a5', 'a1', 'plan', 'c5'), 'sessão do plano mensal com a regra ligada');
select is(pg_temp.col('pl1', 'status'), 'scheduled', 'plano mensal marca direto (a mensalidade é cobrada à parte)');
select isnt(pg_temp.code(pg_temp.book_sql('cd1', 142, '{}', 'a', 'a1', 'a3', 'pending')), 'ok',
  '"Cobrança a definir" com a regra ligada, sem a exceção, é recusada');
select is(pg_temp.has_row('cd1'), '0', 'e não ficou gravada');
select lives_ok(pg_temp.book_sql('cd2', 143, '{"without_payment_note":"Cobrança combinada depois"}', 'a', 'a1', 'a3', 'pending'),
  '"Cobrança a definir" com a exceção');
select is(pg_temp.col('cd2', 'status'), 'scheduled', 'com a exceção: nasce Agendado');

-- ---------------------------------------------------------------------------
-- Pacotes
-- ---------------------------------------------------------------------------
select lives_ok(pg_temp.book_sql('pk1', 150, '{}', 'a', 'a2', 'a1', 'package', 'c2'), 'sessão de pacote à vista já pago');
select is(pg_temp.col('pk1', 'status'), 'scheduled', 'pacote pago marca direto');
select lives_ok(pg_temp.book_sql('pk2', 151, '{}', 'a', 'a4', 'a1', 'package', 'c4'), 'sessão de pacote com a 1.ª parcela paga');
select is(pg_temp.col('pk2', 'status'), 'scheduled', 'pacote com alguma parcela recebida marca direto');
select lives_ok(pg_temp.book_sql('pk3', 152, '{}', 'a', 'a6', 'a1', 'package', 'c1'), 'sessão de pacote por atendimento');
select is(pg_temp.col('pk3', 'status') || ',' || pg_temp.charge('pk3'),
  'pending_payment,deposit:600:pending;balance:1400:pending',
  'pacote por atendimento: pré-marcação, sinal de 6,00 € sobre a sessão de 20,00 €');
select lives_ok(pg_temp.book_sql('pk4', 153, '{}', 'a', 'a3', 'a1', 'package', 'c3'), 'sessão de pacote à vista sem nada recebido');
select is(pg_temp.col('pk4', 'status'), 'pending_payment', 'pacote sem nada recebido: pré-marcação até a 1.ª entrada');
select is(pg_temp.code($$ select public.mark_entry_paid('a3960000-0000-4000-8000-00000000000a',
    'ee396000-0000-4000-8000-000000000003', now(), 'mbway') $$), 'ok', 'a 1.ª entrada da venda é recebida');
select is(pg_temp.col('pk4', 'status'), 'scheduled', 'recebida a 1.ª entrada da venda: a marcação vira Agendado');

-- ---------------------------------------------------------------------------
-- Expirar: fixtures com o relógio no passado são criadas como postgres
-- ---------------------------------------------------------------------------
select lives_ok(pg_temp.book_sql('ex1', 5, '{}', 'a', 'a1', 'a1', 'single', null, 'a3'),
  'ex1: pré-marcação a 5 h, na sala 3');
select lives_ok(pg_temp.book_sql('keep', 160), 'keep: pré-marcação com a espera ainda correndo');
select lives_ok(pg_temp.book_sql('fa1', 5, '{"paid_now_method":"mbway"}', 'a', 'a2'), 'fa1: sinal recebido na hora, a 5 h');
select lives_ok(pg_temp.book_sql('fa2', 6, '{"paid_now_method":"mbway"}', 'a', 'a3'), 'fa2: sinal recebido na hora, a 6 h');

reset role;
-- Sem as colunas novas o bloco é pulado (undefined_column) e as asserções abaixo é que ficam vermelhas.
do $fix$
begin
  -- ex1 venceu; fa1 e fa2 foram marcadas há dois dias (valem as regras do prazo da 1.34).
  -- created_at é chave imutável: o gatilho é desligado só aqui.
  alter table public.appointments disable trigger zz_guard_immutable_keys;
  update public.appointments set payment_hold_until = now() - interval '1 minute'
   where client_request_id = pg_temp.id('ex1');
  update public.appointments set created_at = now() - interval '2 days'
   where client_request_id in (pg_temp.id('fa1'), pg_temp.id('fa2'));
  alter table public.appointments enable trigger zz_guard_immutable_keys;
  -- ex2: pré-marcação vencida que já tem o sinal pago. O banco cria o sinal e o restante sozinho; o
  -- sinal é marcado como pago com o gatilho de confirmação desligado (senão ela seria promovida).
  insert into public.appointments (id, organization_id, client_request_id, patient_id, service_id,
      professional_user_id, starts_at, duration_min, status, charge_kind, price_cents, price_note, payment_hold_until)
  values ('aa396000-0000-4000-8000-0000000000e2', 'a3960000-0000-4000-8000-00000000000a', pg_temp.id('ex2'),
      'f3960000-0000-4000-8000-0000000000a1', 'e3960000-0000-4000-8000-0000000000a1',
      '39600000-0000-4000-8000-000000000002', now() + interval '7 hours', 60, 'pending_payment', 'single', 6000,
      'Teste de preço', now() - interval '1 minute');
  alter table public.finance_entries disable trigger finance_entries_confirm_booking;
  update public.finance_entries set status = 'paid', paid_at = now(), paid_method = 'mbway'
   where appointment_id = 'aa396000-0000-4000-8000-0000000000e2' and appointment_part = 'deposit';
  alter table public.finance_entries enable trigger finance_entries_confirm_booking;
exception when undefined_column then
  null;
end
$fix$;
set local role authenticated;
select pg_temp.act_as('01');

select throws_ok(pg_temp.book_sql('ex1b', 5, '{}', 'a', 'a2', 'a1', 'single', null, 'a3'),
  '23514', 'room_full', 'enquanto não expira, a pré-marcação vencida ainda guarda o horário');

-- Isolamento: a clínica B não expira as pré-marcações da A.
select pg_temp.act_as('05');
select throws_ok(format('select public.expire_payment_holds_for(%L)', pg_temp.org('a')),
  '42501', null, 'B não expira as pré-marcações de A passando o p_org dela');
select is(pg_temp.q(format('select public.expire_payment_holds_for(%L)', pg_temp.org('b'))), '0',
  'B expira só as próprias: nenhuma');
select pg_temp.act_as('01');
select is(pg_temp.col('ex1', 'status'), 'pending_payment', 'a pré-marcação de A ficou intacta depois da tentativa de B');

-- Quem é da clínica expira as da clínica (sem permissão especial).
select pg_temp.act_as('02');
select is(pg_temp.q(format('select public.expire_payment_holds_for(%L)', pg_temp.org('a'))), '2',
  'qualquer membro ativo expira as vencidas da própria clínica: ex1 e ex2 (a keep ainda espera)');
select pg_temp.act_as('01');
select is(pg_temp.col('ex1', 'status') || ',' || pg_temp.col('ex1', 'late_cancel') || ',' || pg_temp.reason_key('ex1'),
  'cancelled,false,payment_expired', 'ex1 vencida: Desmarcado, nunca fora do prazo (a 5 h, com prazo de 24 h), motivo de sistema');
select is(pg_temp.charge('ex1'), '', 'vencida: os lançamentos pendentes somem');
select is(pg_temp.col('ex2', 'status') || ',' || pg_temp.charge('ex2'), 'cancelled,deposit:1800:paid',
  'vencida com sinal já pago: o sinal recebido nunca é apagado, só o restante pendente some');
select is(pg_temp.col('keep', 'status'), 'pending_payment', 'a pré-marcação com a espera correndo não é tocada');
select lives_ok(pg_temp.book_sql('ex1c', 5, '{}', 'a', 'a2', 'a1', 'single', null, 'a3'),
  'vencida: o horário da sala fica livre para outra marcação');
select is(pg_temp.q(format('select public.expire_payment_holds_for(%L)', pg_temp.org('a'))), '0',
  'expirar de novo não faz nada (nada vencido sobrou)');

-- O cron varre todas as clínicas: uma sem o motivo de sistema é pulada, não derruba a rodada das outras.
reset role;
update public.appointments set payment_hold_until = now() - interval '1 minute'
 where client_request_id = pg_temp.id('keep');
alter table public.appointment_status_reasons disable trigger zz_guard_immutable_keys;
update public.appointment_status_reasons set system_key = null
 where organization_id = pg_temp.org('a') and system_key = 'payment_expired';
select lives_ok('select app.expire_payment_holds()', 'sem o motivo de sistema, o cron não falha (pula a clínica)');
update public.appointment_status_reasons set system_key = 'payment_expired'
 where organization_id = pg_temp.org('a') and system_key is null and label like 'Pagamento não confirmado a tempo%';
alter table public.appointment_status_reasons enable trigger zz_guard_immutable_keys;
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.col('keep', 'status'), 'pending_payment', 'a clínica sem o motivo ficou como estava');

-- ---------------------------------------------------------------------------
-- Desmarcar fora do prazo (1.34) com sinal: o administrador escolhe o que se perde
-- ---------------------------------------------------------------------------
select is(pg_temp.mode('deposit', 30, 120, 'deposit'), 'ok', 'o administrador escolhe perder só o sinal');
select lives_ok(pg_temp.cancel_sql('fa1', 'patient'), 'fa1: o paciente desmarca a 5 h (fora do prazo de 24 h)');
select is(pg_temp.col('fa1', 'late_cancel') || ',' || pg_temp.charge('fa1'), 'true,deposit:1800:paid',
  'perde só o sinal: o restante pendente some e o sinal recebido fica');
select is(pg_temp.mode('deposit', 30, 120, 'full'), 'ok', 'o administrador volta a "a consulta inteira"');
select lives_ok(pg_temp.cancel_sql('fa2', 'patient'), 'fa2: o paciente desmarca a 6 h (fora do prazo)');
select is(pg_temp.col('fa2', 'late_cancel') || ',' || pg_temp.charge('fa2'),
  'true,deposit:1800:paid;balance:4200:pending',
  'perde a consulta inteira: a cobrança toda fica, como na 1.34');

-- ---------------------------------------------------------------------------
-- Isolamento A x B
-- ---------------------------------------------------------------------------
select pg_temp.act_as('05');
select is(pg_temp.q($$ select count(*)::text from public.org_settings
   where organization_id = 'a3960000-0000-4000-8000-00000000000a' $$),
  '0', 'a clínica B não lê a regra da A');
select is(pg_temp.q($$ select booking_payment_mode from public.org_settings
   where organization_id = 'b3960000-0000-4000-8000-00000000000b' $$),
  'off', 'a regra da A (Sinal) não vale para B: B segue desligada');
select is(pg_temp.mode('full', null, 60, 'full', 'a'), '42501', 'B não muda a regra de A passando o p_org dela');
select is(pg_temp.q($$ select count(*)::text from public.appointments
   where organization_id = 'a3960000-0000-4000-8000-00000000000a' $$),
  '0', 'B não lê as pré-marcações de A');
select is(pg_temp.pay('keep', 'deposit', 'a'), '22023', 'B não recebe o sinal da pré-marcação de A (entry_not_found)');
select is(pg_temp.code(pg_temp.upd_sql('keep', 'status = ''scheduled''')) || pg_temp.col('keep', 'status'), 'okNULL',
  'a tentativa de B não achou a linha de A (a RLS esconde): sem efeito');
select isnt(pg_temp.code(pg_temp.book_sql('bx1', 100, '{}', 'a', 'b1', 'b1', 'single', null, null, '05')), 'ok',
  'B não marca na clínica A passando o p_org dela');
select is(pg_temp.has_row('bx1'), '0', 'e nada ficou gravado');
select lives_ok(pg_temp.book_sql('b1', 100, '{}', 'b', 'b1', 'b1', 'single', null, 'b1', '05'), 'B marca na própria clínica');
select is(pg_temp.col('b1', 'status'), 'scheduled', 'B (regra desligada) marca direto, como hoje');
select pg_temp.act_as('01');
select is(pg_temp.mode('off', null, 60, 'full', 'b'), '42501', 'A não muda a regra de B passando o p_org dela');
select is(pg_temp.mode('deposit', 30, 120, 'full'), 'ok', 'a regra de A segue como estava');

reset role;

-- ===========================================================================
-- Como postgres: checks da tabela, autoria no registro e a mudança da regra
-- ===========================================================================
select throws_ok(
  $$ update public.appointments set payment_hold_until = null where client_request_id = pg_temp.id('keep') $$,
  '23514', null, 'Aguardando pagamento sem o prazo da espera (payment_hold_until) é recusado');
select cmp_ok(
  (select count(*)::int from app.audit_log l
    where l.organization_id = 'a3960000-0000-4000-8000-00000000000a'
      and l.entity = 'public.appointments' and l.action = 'update'
      and l.entity_id = (select a.id::text from public.appointments a where a.client_request_id = pg_temp.id('d1'))
      and l.actor_user_id = '39600000-0000-4000-8000-000000000001'
      and l.after ->> 'status' = 'scheduled'),
  '>=', 1, 'o sinal recebido que confirmou a marcação fica no registro de atividades, com quem recebeu');
select cmp_ok(
  (select count(*)::int from app.audit_log l
    where l.organization_id = 'a3960000-0000-4000-8000-00000000000a'
      and l.entity = 'public.org_settings' and l.action = 'update'
      and l.actor_user_id = '39600000-0000-4000-8000-000000000004'),
  '>=', 1, 'a mudança da regra fica no registro de atividades, com quem mudou');

select * from finish();
rollback;
