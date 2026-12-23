-- Tarefa 1.34: prazo para desmarcar ou remarcar sem perder a sessão.
-- Cobre: prazo da clínica (org_settings.cancel_deadline_hours, de fábrica 24, 0 a 168, só quem tem
-- clinic_settings.hours_edit muda, registrado), as colunas novas de public.appointments e seus checks,
-- o gatilho app.appointments_late_cancel (quem decide é o banco; "quem pediu" obrigatório; perdão só
-- com agenda.waive_late_cancel; motivos de sistema e manutenção direta nunca perdem; agente de IA
-- segue a regra), a conta de sessão usada (session_numbers, sale_balances, patient_summary,
-- check_sale_usage, app.appointment_uses_session), a cobrança (avulsa e por atendimento ficam fora do
-- prazo, somem dentro dele), o horário liberado (sala e turma da 1.18), public.reschedule_appointment
-- e a trava da hora direta (late_reschedule_needs_choice) e o isolamento entre as clínicas A e B.
-- O relógio é o do banco: as horas dos atendimentos são relativas a now(), que fixa na transação.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(176);
-- 1.48: este teste marca em datas e horas soltas; a recusa de horário tem o próprio teste (652).
alter table public.appointments disable trigger appointments_slot;
-- As vendas de pacote semeadas aqui são "vendas antigas" (sem pack); a regra do pack é do 392.
alter table public.sales disable trigger sales_check_pack;

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a3940000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-394-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b3940000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-394-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 30);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-394-%';

insert into auth.users (id, email)
select ('39400000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste394.local'
  from unnest(array['01','02','03','04','05','06','07','08']) as n;

insert into public.roles (id, organization_id, name) values
  ('c3940000-0000-4000-8000-000000000003', 'a3940000-0000-4000-8000-00000000000a', 'Só situação'),
  ('c3940000-0000-4000-8000-000000000004', 'a3940000-0000-4000-8000-00000000000a', 'Perdoa'),
  ('c3940000-0000-4000-8000-000000000006', 'a3940000-0000-4000-8000-00000000000a', 'Só horários'),
  ('c3940000-0000-4000-8000-000000000007', 'a3940000-0000-4000-8000-00000000000a', 'Só ver'),
  ('c3940000-0000-4000-8000-000000000008', 'a3940000-0000-4000-8000-00000000000a', 'Cria só os seus');

-- A ordem importa: a dependência (depends_on) precisa estar no mesmo perfil.
insert into public.role_permissions (role_id, organization_id, permission_key, scope, level) values
  ('c3940000-0000-4000-8000-000000000003', 'a3940000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null),
  ('c3940000-0000-4000-8000-000000000003', 'a3940000-0000-4000-8000-00000000000a', 'agenda.change_status', 'team', 'free'),
  ('c3940000-0000-4000-8000-000000000004', 'a3940000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null),
  ('c3940000-0000-4000-8000-000000000004', 'a3940000-0000-4000-8000-00000000000a', 'agenda.edit', 'team', null),
  ('c3940000-0000-4000-8000-000000000004', 'a3940000-0000-4000-8000-00000000000a', 'agenda.change_status', 'team', 'free'),
  ('c3940000-0000-4000-8000-000000000006', 'a3940000-0000-4000-8000-00000000000a', 'clinic_settings.hours_view', null, null),
  ('c3940000-0000-4000-8000-000000000006', 'a3940000-0000-4000-8000-00000000000a', 'clinic_settings.hours_edit', null, null),
  ('c3940000-0000-4000-8000-000000000007', 'a3940000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null),
  ('c3940000-0000-4000-8000-000000000008', 'a3940000-0000-4000-8000-00000000000a', 'agenda.view', 'team', null),
  ('c3940000-0000-4000-8000-000000000008', 'a3940000-0000-4000-8000-00000000000a', 'agenda.create', 'own', null),
  ('c3940000-0000-4000-8000-000000000008', 'a3940000-0000-4000-8000-00000000000a', 'agenda.edit', 'team', null),
  ('c3940000-0000-4000-8000-000000000008', 'a3940000-0000-4000-8000-00000000000a', 'agenda.change_status', 'team', 'free');

-- A permissão nova entra à parte: sem a permissão no catálogo a chave estrangeira recusa, e o resto
-- do arquivo deve falhar por asserção (cada uma pelo comportamento que falta), não pela preparação.
do $perdoa$
begin
  insert into public.role_permissions (role_id, organization_id, permission_key, scope, level)
  values ('c3940000-0000-4000-8000-000000000004', 'a3940000-0000-4000-8000-00000000000a',
          'agenda.waive_late_cancel', null, null);
exception when foreign_key_violation then
  null;
end
$perdoa$;

-- 01 admin A; 02 profissional A (perfil de fábrica, só os dele); 03 vê e muda a situação, sem
-- editar nem perdoar; 04 igual ao 03 mais editar e perdoar; 05 admin B; 06 só edita horários da
-- clínica; 07 só vê a agenda.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('39400000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a3940000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'Administrador(a)'),
    ('a3940000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'Profissional'),
    ('a3940000-0000-4000-8000-00000000000a'::uuid, '03', 'administrative', 'Só situação'),
    ('a3940000-0000-4000-8000-00000000000a'::uuid, '04', 'administrative', 'Perdoa'),
    ('b3940000-0000-4000-8000-00000000000b'::uuid, '05', 'health_professional', 'Administrador(a)'),
    ('a3940000-0000-4000-8000-00000000000a'::uuid, '06', 'administrative', 'Só horários'),
    ('a3940000-0000-4000-8000-00000000000a'::uuid, '07', 'administrative', 'Só ver'),
    ('a3940000-0000-4000-8000-00000000000a'::uuid, '08', 'health_professional', 'Cria só os seus')
  ) as v(org, n, kind, role_name);

insert into public.patients (id, organization_id, full_name) values
  ('f3940000-0000-4000-8000-0000000000a1', 'a3940000-0000-4000-8000-00000000000a', 'Ana Alves'),
  ('f3940000-0000-4000-8000-0000000000a2', 'a3940000-0000-4000-8000-00000000000a', 'Bia Alves'),
  ('f3940000-0000-4000-8000-0000000000a3', 'a3940000-0000-4000-8000-00000000000a', 'Cris Alves'),
  ('f3940000-0000-4000-8000-0000000000a4', 'a3940000-0000-4000-8000-00000000000a', 'Davi Alves'),
  ('f3940000-0000-4000-8000-0000000000a5', 'a3940000-0000-4000-8000-00000000000a', 'Eva Alves'),
  ('f3940000-0000-4000-8000-0000000000a6', 'a3940000-0000-4000-8000-00000000000a', 'Fábio Alves'),
  ('f3940000-0000-4000-8000-0000000000a7', 'a3940000-0000-4000-8000-00000000000a', 'Gil Alves'),
  ('f3940000-0000-4000-8000-0000000000b1', 'b3940000-0000-4000-8000-00000000000b', 'Bruno de B');

-- a1 Fisioterapia (avulso 60,00 €, pacote, plano); a2 Aula em grupo (turma da 1.18); b1 de B.
insert into public.services (id, organization_id, name, duration_min, sells_single, sells_package,
    sells_plan, single_price_cents, plan_sessions_per_week, is_group_class) values
  ('e3940000-0000-4000-8000-0000000000a1', 'a3940000-0000-4000-8000-00000000000a', 'Fisioterapia', 60,
   true, true, true, 6000, 2, false),
  ('e3940000-0000-4000-8000-0000000000a2', 'a3940000-0000-4000-8000-00000000000a', 'Aula em grupo', 60,
   true, false, false, 3000, null, true),
  ('e3940000-0000-4000-8000-0000000000b1', 'b3940000-0000-4000-8000-00000000000b', 'Serviço de B', 60,
   true, false, false, 4000, null, false);

insert into public.rooms (id, organization_id, name, capacity) values
  ('d3940000-0000-4000-8000-0000000000a1', 'a3940000-0000-4000-8000-00000000000a', 'Sala 1', 1),
  ('d3940000-0000-4000-8000-0000000000a2', 'a3940000-0000-4000-8000-00000000000a', 'Sala da turma', 2),
  ('d3940000-0000-4000-8000-0000000000b1', 'b3940000-0000-4000-8000-00000000000b', 'Sala de B', 4);

-- Vendas: S1 pacote de 3 por atendimento (a1); S2 pacote de 1 por atendimento (a2); S3 plano (a3);
-- S4 pacote de 2 por atendimento que será cancelado (a7).
insert into public.sales (id, organization_id, patient_id, service_id, kind, quantity, plan_months,
    period_start, period_end, full_price_cents, discount_cents, total_cents, unit_price_cents,
    payment_mode, sold_on, client_request_id) values
  ('5a394000-0000-4000-8000-0000000000c1', 'a3940000-0000-4000-8000-00000000000a', 'f3940000-0000-4000-8000-0000000000a1',
   'e3940000-0000-4000-8000-0000000000a1', 'package', 3, null, null, null, 6000, 0, 6000, 2000,
   'per_session', current_date, gen_random_uuid()),
  ('5a394000-0000-4000-8000-0000000000c2', 'a3940000-0000-4000-8000-00000000000a', 'f3940000-0000-4000-8000-0000000000a2',
   'e3940000-0000-4000-8000-0000000000a1', 'package', 1, null, null, null, 2000, 0, 2000, 2000,
   'per_session', current_date, gen_random_uuid()),
  ('5a394000-0000-4000-8000-0000000000c5', 'a3940000-0000-4000-8000-00000000000a', 'f3940000-0000-4000-8000-0000000000a5',
   'e3940000-0000-4000-8000-0000000000a1', 'package', 1, null, null, null, 2000, 0, 2000, 2000,
   'per_session', current_date, gen_random_uuid()),
  ('5a394000-0000-4000-8000-0000000000c3', 'a3940000-0000-4000-8000-00000000000a', 'f3940000-0000-4000-8000-0000000000a3',
   'e3940000-0000-4000-8000-0000000000a1', 'plan', 8, 1, current_date - 10, current_date + 20, 8000, 0, 8000, 1000,
   'upfront', current_date, gen_random_uuid()),
  ('5a394000-0000-4000-8000-0000000000c4', 'a3940000-0000-4000-8000-00000000000a', 'f3940000-0000-4000-8000-0000000000a7',
   'e3940000-0000-4000-8000-0000000000a1', 'package', 2, null, null, null, 4000, 0, 4000, 2000,
   'per_session', current_date, gen_random_uuid());

-- ---------------------------------------------------------------------------
-- Ajudantes. Atendimento: id de 2 caracteres; horas em relação a now() (negativo = passado);
-- criado há p_created_min minutos (como postgres o created_at escolhido vale).
-- ---------------------------------------------------------------------------
create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '39400000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;

-- Id fixo derivado do nome do atendimento (nomes legíveis, sem exigir hexadecimal).
create function pg_temp.id(p text) returns uuid language sql immutable as $$
  select ('aa394000-0000-4000-8000-' || substr(md5('394' || p), 1, 12))::uuid
$$;

create function pg_temp.mk(
  p_id text, p_hours numeric, p_kind text default 'single', p_sale text default null,
  p_status text default 'scheduled', p_created_min integer default 2880, p_patient text default 'a1',
  p_service text default 'a1', p_room text default null, p_pro text default '02')
returns void language sql as $$
  insert into public.appointments (id, organization_id, patient_id, service_id, room_id,
      professional_user_id, starts_at, duration_min, status, charge_kind, price_cents, price_note,
      sale_id, created_at)
  values (pg_temp.id(p_id), 'a3940000-0000-4000-8000-00000000000a',
      ('f3940000-0000-4000-8000-0000000000' || p_patient)::uuid,
      ('e3940000-0000-4000-8000-0000000000' || p_service)::uuid,
      ('d3940000-0000-4000-8000-0000000000' || p_room)::uuid,
      ('39400000-0000-4000-8000-0000000000' || p_pro)::uuid,
      now() + make_interval(mins => round(p_hours * 60)::integer), 60, p_status, p_kind,
      case when p_kind = 'single' then case when p_service = 'a2' then 3000 else 6000 end end,
      case when p_kind = 'single' then 'Teste de preço' end,
      case when p_sale is not null then ('5a394000-0000-4000-8000-0000000000' || p_sale)::uuid end,
      now() - make_interval(mins => p_created_min))
$$;

-- Motivo da lista da clínica, pelo texto (definer: o teste também o usa onde a RLS esconde).
create function pg_temp.reason(p_label text, p_org text default 'a') returns uuid
language sql security definer as $$
  select id from public.appointment_status_reasons
   where organization_id = (p_org || '3940000-0000-4000-8000-00000000000' || p_org)::uuid and label = p_label
$$;

-- Desmarcar pela tabela, como a tela faz. Sem "quem pediu" a coluna nem entra no comando.
create function pg_temp.cancel_sql(p_id text, p_by text, p_extra text default '') returns text
language sql as $$
  select format('update public.appointments set status = ''cancelled'', status_reason_id = %L%s %s where id = %L',
    pg_temp.reason('Outro'),
    case when p_by is null then '' else ', cancel_requested_by = ' || quote_literal(p_by) end,
    p_extra, pg_temp.id(p_id))
$$;

create function pg_temp.set_sql(p_id text, p_set text) returns text language sql as $$
  select format('update public.appointments set %s where id = %L', p_set, pg_temp.id(p_id))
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

-- Roda um comando e devolve 'ok' ou o sqlstate do erro (para o que o plano não nomeia).
create function pg_temp.code(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end $$;

create function pg_temp.late(p text) returns text language sql as $$
  select pg_temp.q(format('select late_cancel::text from public.appointments where id = %L', pg_temp.id(p)))
$$;
create function pg_temp.col(p text, p_col text) returns text language sql as $$
  select pg_temp.q(format('select %I::text from public.appointments where id = %L', p_col, pg_temp.id(p)))
$$;

-- Lançamento do atendimento: "valor,situação" (vazio = nenhum).
create function pg_temp.charge(p text) returns text language sql security definer as $$
  select coalesce(string_agg(concat_ws(',', e.amount_cents, e.status), ';'), '')
    from public.finance_entries e where e.appointment_id = pg_temp.id(p)
$$;

-- Remarcar pela função, como a tela faz (o profissional é o do atendimento, a sala não muda).
create function pg_temp.resched(p_id text, p_new_hours numeric, p_by text, p_waiver text default null,
    p_org text default 'a3940000-0000-4000-8000-00000000000a', p_expected timestamptz default null)
returns text language sql as $$
  select format('select public.reschedule_appointment(%L, %L, now() + make_interval(mins => %s), %L, null, %L, %L, %s, %L)',
    p_org, pg_temp.id(p_id), round(p_new_hours * 60)::integer, '39400000-0000-4000-8000-000000000002',
    p_by, p_waiver,
    coalesce(quote_literal(p_expected) || '::timestamptz',
      format('(select a.updated_at from public.appointments a where a.id = %L)', pg_temp.id(p_id))),
    pg_temp.reason('Outro'))
$$;

grant execute on function pg_temp.act_as(text), pg_temp.id(text),
  pg_temp.mk(text, numeric, text, text, text, integer, text, text, text, text),
  pg_temp.reason(text, text), pg_temp.cancel_sql(text, text, text), pg_temp.q(text),
  pg_temp.code(text), pg_temp.late(text), pg_temp.col(text, text), pg_temp.charge(text),
  pg_temp.resched(text, numeric, text, text, text, timestamptz), pg_temp.set_sql(text, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Atendimentos (tudo aqui como postgres, para o created_at escolhido valer).
-- Avulsos de 60,00 € da Ana (a1), com o prazo de fábrica de 24 h:
-- ---------------------------------------------------------------------------
select pg_temp.mk('s1', 5);                       -- paciente desmarca a 5 h: perde
select pg_temp.mk('s2', 30);                      -- paciente desmarca a 30 h: não perde
select pg_temp.mk('s3', 1);                       -- clínica desmarca a 1 h: não perde
select pg_temp.mk('s4', 5);                       -- sem "quem pediu"
select pg_temp.mk('s5', 5, p_created_min => 10);  -- marcado há 10 min: não perde
select pg_temp.mk('s6', 5, p_created_min => 20);  -- marcado há 20 min: perde
select pg_temp.mk('s7', 5);                       -- a tela manda late_cancel = false
select pg_temp.mk('s8', 30);                      -- a tela manda late_cancel = true
select pg_temp.mk('s9', 24);                      -- exatamente no prazo: não perde
select pg_temp.mk('s10', 5);                      -- perdão sem permissão
select pg_temp.mk('s11', 5);                      -- perdão pelo administrador
select pg_temp.mk('s12', 5);                      -- perdão por perfil com a permissão
select pg_temp.mk('s13', 5);                      -- perfil que muda a situação mas não edita
select pg_temp.mk('s14', 5);                      -- justificativa curta demais
select pg_temp.mk('s15', 5);                      -- com prazo 0
select pg_temp.mk('s16', 30);                     -- justificativa sem permissão, dentro do prazo
select pg_temp.mk('s17', 5);                      -- manutenção direta no banco
select pg_temp.mk('s18', 5);                      -- desmarca fora do prazo e volta a Agendado
select pg_temp.mk('ck', 50);                      -- só para os checks da tabela
select pg_temp.mk('f1', 5);                       -- pela função set_appointment_status
select pg_temp.mk('f2', 5);
select pg_temp.mk('c1', 5, 'courtesy');           -- cortesia
select pg_temp.mk('iso', 5);                      -- alvo da clínica B
select pg_temp.mk('ag1', 5);                      -- agente de IA
select pg_temp.mk('ag2', 5);

-- Pacote S1 (3 sessões, 20,00 € cada): k1 realizada, k2 a 5 h, k3 daqui a 10 dias.
select pg_temp.mk('k1', -72, 'package', 'c1', 'done', 6000);
select pg_temp.mk('k2', 5, 'package', 'c1');
select pg_temp.mk('k3', 240, 'package', 'c1');
-- Pacote S2 (1 sessão): m1 a 30 h.
select pg_temp.mk('m1', 30, 'package', 'c2', p_patient => 'a2');
-- Pacote S5 (1 sessão): x1 a 5 h.
select pg_temp.mk('x1', 5, 'package', 'c5', p_patient => 'a5');
-- Plano S3: p1 a 5 h.
select pg_temp.mk('p1', 5, 'plan', 'c3', p_patient => 'a3');
-- Pacote S4 (cancelado pela venda): y1 a 2 h. Paciente a6 (excluído): z1 a 2 h.
select pg_temp.mk('y1', 2, 'package', 'c4', p_patient => 'a7');
select pg_temp.mk('z1', 2, p_patient => 'a6');
-- Remarcações.
select pg_temp.mk('r1', 5);   -- paciente, fora do prazo: original perde e nasce outra
update public.appointments set notes = 'Trazer os exames' where id = pg_temp.id('r1');
select pg_temp.mk('r2', 5);   -- clínica: só move
select pg_temp.mk('r3', 30);  -- paciente, dentro do prazo: só move
select pg_temp.mk('r4', 5);   -- paciente com perdão do administrador: só move
select pg_temp.mk('r5', 5);   -- perdão sem permissão
select pg_temp.mk('r6', 5);   -- hora mudada direto na tabela, dentro da janela
select pg_temp.mk('r7', 30);  -- hora mudada direto na tabela, fora da janela
select pg_temp.mk('r8', 5);   -- perfil sem agenda.edit
select pg_temp.mk('r9', 5);   -- versão velha
select pg_temp.mk('r10', 5);  -- perfil que edita e não cria (04)
select pg_temp.mk('r11', 5);  -- perfil que cria só os seus (08)
select pg_temp.mk('r12', 5);  -- idem, para o profissional dele
-- Situação junto com a hora: t1 a t4 a 5 h; t5 há 3 dias; t6 fora da janela.
select pg_temp.mk('t1', 5);
select pg_temp.mk('t2', 5);
select pg_temp.mk('t3', 5);
select pg_temp.mk('t4', 5);
select pg_temp.mk('t5', -72);
select pg_temp.mk('t6', 30);
-- Horário liberado: sala de 1 vaga e turma de 2 vagas (1.18).
select pg_temp.mk('rm', 5, p_room => 'a1');
select pg_temp.mk('g1', 3, p_patient => 'a4', p_service => 'a2', p_room => 'a2');
select pg_temp.mk('g2', 3, p_patient => 'a5', p_service => 'a2', p_room => 'a2');

-- Clínica B: um atendimento a 5 h.
insert into public.appointments (id, organization_id, patient_id, service_id,
    professional_user_id, starts_at, duration_min, charge_kind, price_cents, price_note, created_at)
values ('aa394000-0000-4000-8000-0000000000bb', 'b3940000-0000-4000-8000-00000000000b',
    'f3940000-0000-4000-8000-0000000000b1', 'e3940000-0000-4000-8000-0000000000b1',
    '39400000-0000-4000-8000-000000000005', now() + interval '5 hours', 60, 'single', 4000,
    'Teste de preço', now() - interval '2 days');

-- ===========================================================================
-- Estrutura (como postgres)
-- ===========================================================================
select has_column('public', 'appointments', 'cancel_requested_by', 'appointments.cancel_requested_by existe');
select has_column('public', 'appointments', 'late_cancel', 'appointments.late_cancel existe');
select has_column('public', 'appointments', 'late_cancel_waived_by', 'appointments.late_cancel_waived_by existe');
select has_column('public', 'appointments', 'late_cancel_waiver_note', 'appointments.late_cancel_waiver_note existe');
select has_column('public', 'org_settings', 'cancel_deadline_hours', 'org_settings.cancel_deadline_hours existe');
select is(
  (select column_default from information_schema.columns
    where table_schema = 'public' and table_name = 'org_settings' and column_name = 'cancel_deadline_hours'),
  '24', 'o prazo de fábrica é 24 h (clínicas existentes recebem 24 ao criar a coluna)'
);
select is(
  pg_temp.q($$ select cancel_deadline_hours::text from public.org_settings
                where organization_id = 'a3940000-0000-4000-8000-00000000000a' $$),
  '24', 'clínica nova: prazo de 24 h'
);
select ok(
  exists (select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
           join pg_namespace n on n.oid = p.pronamespace
          where t.tgrelid = 'public.appointments'::regclass and not t.tgisinternal
            and n.nspname = 'app' and p.proname = 'appointments_late_cancel'),
  'o gatilho app.appointments_late_cancel está ligado em public.appointments'
);
select ok(
  coalesce((select not has_function_privilege('anon', p.oid, 'EXECUTE')
                and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' and p.proname = 'appointments_late_cancel'), false),
  'a função do gatilho não é chamável pela API'
);
select ok(
  coalesce((select count(*) = 2
                   and bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE')
                                and not has_function_privilege('anon', p.oid, 'EXECUTE'))
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('set_cancel_deadline', 'reschedule_appointment')), false),
  'set_cancel_deadline e reschedule_appointment: GRANT só a authenticated'
);
select has_function('app', 'appointment_uses_session', 'app.appointment_uses_session existe');
select is(
  (select c.area || '|' || c.depends_on::text || '|' || c.has_scope::text || '|' || c.restricted::text
     from public.permission_catalog c where c.key = 'agenda.waive_late_cancel'),
  'agenda|{agenda.edit}|false|false',
  'catálogo: agenda.waive_late_cancel (área agenda, depende de agenda.edit, sem alcance, não restrita)'
);
select is(
  (select count(*)::int from public.role_permissions rp
     join public.roles r on r.id = rp.role_id and r.organization_id = rp.organization_id
    where rp.permission_key = 'agenda.waive_late_cancel' and not r.is_protected
      and r.organization_id = 'a3940000-0000-4000-8000-00000000000a'
      and r.name <> 'Perdoa'),
  0, 'perfis de fábrica da clínica nova nascem sem o perdão (só o Administrador)'
);
select is(
  (select count(*)::int from public.role_permissions rp
     join public.roles r on r.id = rp.role_id and r.organization_id = rp.organization_id
    where rp.permission_key = 'agenda.waive_late_cancel' and not r.is_protected
      and r.organization_id <> 'a3940000-0000-4000-8000-00000000000a'),
  0, 'nenhum perfil comum de outra clínica ganhou o perdão por retroativo'
);

-- Checks da tabela (como postgres: valem para todo papel).
select throws_ok(
  $$ update public.appointments set late_cancel = true where id = pg_temp.id('ck') $$,
  '23514', null, 'late_cancel só existe com a marcação Desmarcada'
);
select throws_ok(
  $$ update public.appointments set late_cancel_waiver_note = 'Justificativa válida' where id = pg_temp.id('ck') $$,
  '23514', null, 'justificativa do perdão sem quem perdoou é recusada'
);
select throws_ok(
  $$ update public.appointments set late_cancel_waived_by = '39400000-0000-4000-8000-000000000001',
       late_cancel_waiver_note = 'abc' where id = pg_temp.id('ck') $$,
  '23514', null, 'justificativa do perdão com menos de 5 caracteres é recusada'
);
select throws_ok(
  $$ update public.appointments set cancel_requested_by = 'someone' where id = pg_temp.id('ck') $$,
  '23514', null, 'cancel_requested_by só aceita patient ou clinic'
);

-- Manutenção direta no banco (sem pessoa nem agente): desmarca sem "quem pediu" e nunca perde.
select lives_ok(
  format('update public.appointments set status = ''cancelled'' where id = %L', pg_temp.id('s17')),
  'manutenção direta no banco desmarca sem pedir "quem pediu"'
);
select is(pg_temp.late('s17'), 'false', 'a manutenção direta nunca perde a sessão');

-- ===========================================================================
-- Como pessoas da clínica A
-- ===========================================================================
set local role authenticated;
select pg_temp.act_as('01');

-- ---------------------------------------------------------------------------
-- O prazo da clínica
-- ---------------------------------------------------------------------------
select is(pg_temp.q($$ select cancel_deadline_hours::text from public.org_settings
   where organization_id = 'a3940000-0000-4000-8000-00000000000a' $$),
  '24', 'o administrador lê o prazo de fábrica: 24 h');
select pg_temp.act_as('02');
select throws_ok(
  $$ select public.set_cancel_deadline('a3940000-0000-4000-8000-00000000000a', 12) $$,
  '42501', 'forbidden', 'profissional (sem hours_edit) não muda o prazo'
);
select pg_temp.act_as('03');
select throws_ok(
  $$ select public.set_cancel_deadline('a3940000-0000-4000-8000-00000000000a', 12) $$,
  '42501', 'forbidden', 'quem só vê e muda a situação da agenda não muda o prazo'
);
select pg_temp.act_as('06');
select lives_ok(
  $$ select public.set_cancel_deadline('a3940000-0000-4000-8000-00000000000a', 12) $$,
  'só clinic_settings.hours_edit basta para mudar o prazo'
);
select pg_temp.act_as('01');
select is(pg_temp.q($$ select cancel_deadline_hours::text from public.org_settings
   where organization_id = 'a3940000-0000-4000-8000-00000000000a' $$),
  '12', 'o prazo ficou em 12 h');
select ok(
  pg_temp.code($$ select public.set_cancel_deadline('a3940000-0000-4000-8000-00000000000a', 169) $$)
    in ('22023', '23514'), 'acima de 168 h é recusado');
select ok(
  pg_temp.code($$ select public.set_cancel_deadline('a3940000-0000-4000-8000-00000000000a', -1) $$)
    in ('22023', '23514'), 'prazo negativo é recusado');
select is(pg_temp.q($$ select cancel_deadline_hours::text from public.org_settings
   where organization_id = 'a3940000-0000-4000-8000-00000000000a' $$),
  '12', 'o valor recusado não mudou o prazo');
select lives_ok(
  $$ select public.set_cancel_deadline('a3940000-0000-4000-8000-00000000000a', 168) $$,
  '168 h (7 dias) é aceito');
select lives_ok(
  $$ select public.set_cancel_deadline('a3940000-0000-4000-8000-00000000000a', 24) $$,
  'o administrador devolve o prazo a 24 h');
select is(pg_temp.q($$ select cancel_deadline_hours::text from public.org_settings
   where organization_id = 'a3940000-0000-4000-8000-00000000000a' $$),
  '24', 'prazo de volta a 24 h');

-- ---------------------------------------------------------------------------
-- Desmarcar com o prazo de 24 h (administrador, pela tabela, como a tela faz)
-- ---------------------------------------------------------------------------
-- Paciente a 5 h: perde. Avulsa pendente continua a cobrar.
select lives_ok(pg_temp.cancel_sql('s1', 'patient'), 'paciente desmarca a 5 h (prazo 24)');
select is(pg_temp.late('s1'), 'true', 'a 5 h do prazo de 24 h: desmarcado fora do prazo');
select is(pg_temp.col('s1', 'cancel_requested_by'), 'patient', 'fica registrado quem pediu');
select is(pg_temp.charge('s1'), '6000,pending', 'fora do prazo a cobrança avulsa pendente continua');

-- Paciente a 30 h: sem perda, e a avulsa pendente some.
select lives_ok(pg_temp.cancel_sql('s2', 'patient'), 'paciente desmarca a 30 h');
select is(pg_temp.late('s2'), 'false', 'a 30 h do prazo de 24 h: sem perda');
select is(pg_temp.charge('s2'), '', 'dentro do prazo a avulsa pendente é retirada');

-- Clínica a 1 h: nunca perde.
select lives_ok(pg_temp.cancel_sql('s3', 'clinic'), 'clínica desmarca a 1 h');
select is(pg_temp.late('s3'), 'false', 'quando a clínica desmarca, o paciente nunca perde');
select is(pg_temp.col('s3', 'cancel_requested_by'), 'clinic', 'fica registrado que foi a clínica');
select is(pg_temp.charge('s3'), '', 'e a cobrança pendente sai');

-- Sem "quem pediu": recusado, e a marcação continua agendada.
select throws_ok(pg_temp.cancel_sql('s4', null), '23514', 'cancel_requester_required',
  'desmarcar sem dizer quem pediu é recusado');
select is(pg_temp.col('s4', 'status'), 'scheduled', 'a marcação recusada continua Agendada');

-- Marcada há 10 min: sem perda; há 20 min: perde.
select lives_ok(pg_temp.cancel_sql('s5', 'patient'), 'marcação criada há 10 min é desmarcada pelo paciente');
select is(pg_temp.late('s5'), 'false', 'criada há menos de 15 min: sem perda (erro de digitação)');
select lives_ok(pg_temp.cancel_sql('s6', 'patient'), 'marcação criada há 20 min é desmarcada pelo paciente');
select is(pg_temp.late('s6'), 'true', 'criada há mais de 15 min: perde normalmente');

-- No limite exato do prazo (faltam 24 h): ainda não perde.
select lives_ok(pg_temp.cancel_sql('s9', 'patient'), 'paciente desmarca faltando exatamente 24 h');
select is(pg_temp.late('s9'), 'false', 'exatamente no prazo: sem perda');

-- A tela não decide: late_cancel vindo da tela é ignorado.
select 1 where pg_temp.code(pg_temp.cancel_sql('s7', 'patient', ', late_cancel = false')) is null;
select is(pg_temp.late('s7'), 'true', 'a tela mandando late_cancel = false fora do prazo é ignorada');
select 1 where pg_temp.code(pg_temp.cancel_sql('s8', 'patient', ', late_cancel = true')) is null;
select is(pg_temp.late('s8'), 'false', 'a tela mandando late_cancel = true dentro do prazo é ignorada');
select 1 where pg_temp.code(format('update public.appointments set late_cancel = false where id = %L', pg_temp.id('s1'))) is null;
select is(pg_temp.late('s1'), 'true', 'a marca não se tira depois, por update na tabela');
select 1 where pg_temp.code(format('update public.appointments set late_cancel = true where id = %L', pg_temp.id('s2'))) is null;
select is(pg_temp.late('s2'), 'false', 'a marca não se põe depois, por update na tabela');

-- A marca some quando a marcação volta a Agendado.
select lives_ok(pg_temp.cancel_sql('s18', 'patient'), 's18 desmarcada fora do prazo');
select lives_ok(
  format('update public.appointments set status = ''scheduled'' where id = %L', pg_temp.id('s18')),
  's18 volta a Agendado');
select is(pg_temp.late('s18'), 'false', 'Agendado de novo: sem a marca de fora do prazo');

-- Pela função set_appointment_status (com "quem pediu" e a justificativa do perdão).
select lives_ok(
  format('select public.set_appointment_status(%L, %L, ''cancelled'', %L, null, ''patient'', null)',
    'a3940000-0000-4000-8000-00000000000a', pg_temp.id('f1'), pg_temp.reason('Outro')),
  'set_appointment_status aceita "quem pediu"');
select is(pg_temp.late('f1'), 'true', 'a função também marca fora do prazo');
select throws_ok(
  format('select public.set_appointment_status(%L, %L, ''cancelled'', %L, null, null, null)',
    'a3940000-0000-4000-8000-00000000000a', pg_temp.id('f2'), pg_temp.reason('Outro')),
  '23514', 'cancel_requester_required', 'a função sem "quem pediu" é recusada');

-- Cortesia e plano mensal: a marca fica, mas não há dinheiro a perder.
select lives_ok(pg_temp.cancel_sql('c1', 'patient'), 'paciente desmarca a cortesia a 5 h');
select is(pg_temp.late('c1'), 'true', 'cortesia: a marca fica');
select is(pg_temp.charge('c1'), '', 'cortesia: não nasce cobrança');
select lives_ok(pg_temp.cancel_sql('p1', 'patient'), 'paciente desmarca o plano mensal a 5 h');
select is(pg_temp.late('p1'), 'true', 'plano mensal: a marca fica');
select is(pg_temp.charge('p1'), '', 'plano mensal: nada de cobrança por sessão');

-- ---------------------------------------------------------------------------
-- Perdão
-- ---------------------------------------------------------------------------
-- 02 (perfil de fábrica, vê e muda a situação dos seus) não perdoa.
select pg_temp.act_as('02');
select is(app.has_permission('a3940000-0000-4000-8000-00000000000a', 'agenda.waive_late_cancel'),
  false, 'o Profissional de fábrica não tem agenda.waive_late_cancel');
select throws_ok(pg_temp.cancel_sql('s10', 'patient', ', late_cancel_waiver_note = ''Paciente avisou a doença'''),
  '42501', 'waive_not_allowed', 'perdão sem a permissão é recusado');
select is(pg_temp.col('s10', 'status'), 'scheduled', 'a marcação do perdão recusado continua Agendada');
select throws_ok(pg_temp.cancel_sql('s16', 'patient', ', late_cancel_waiver_note = ''Paciente avisou a doença'''),
  '42501', 'waive_not_allowed', 'justificativa de perdão sem permissão é recusada também dentro do prazo');

-- 03 lê e muda a situação, sem editar: desmarca fora do prazo (as colunas novas acompanham a situação).
select pg_temp.act_as('03');
select lives_ok(pg_temp.cancel_sql('s13', 'patient'),
  'perfil que só muda a situação desmarca com "quem pediu" (as colunas novas não exigem agenda.edit)');
select is(pg_temp.late('s13'), 'true', 'e a perda vale também para ele');

-- Administrador perdoa: justificativa curta demais é recusada; a válida perdoa e o banco grava quem.
select pg_temp.act_as('01');
select is(app.has_permission('a3940000-0000-4000-8000-00000000000a', 'agenda.waive_late_cancel'),
  true, 'o Administrador tem agenda.waive_late_cancel');
select throws_ok(pg_temp.cancel_sql('s14', 'patient', ', late_cancel_waiver_note = ''abc'''),
  '23514', null, 'justificativa com menos de 5 caracteres é recusada');
select lives_ok(pg_temp.cancel_sql('s11', 'patient', ', late_cancel_waiver_note = ''Paciente com internação urgente'''),
  'administrador perdoa a perda com justificativa');
select is(pg_temp.late('s11'), 'false', 'perdoado: Desmarcado normal, sem perda');
select is(pg_temp.col('s11', 'late_cancel_waived_by'), '39400000-0000-4000-8000-000000000001',
  'o banco grava quem perdoou');
select is(pg_temp.col('s11', 'late_cancel_waiver_note'), 'Paciente com internação urgente',
  'a justificativa fica guardada');
select is(pg_temp.charge('s11'), '', 'perdoado: a cobrança pendente sai');

-- Perfil comum com a permissão dada pelo administrador: perdoa, e o autor vem do banco, não da tela.
select pg_temp.act_as('04');
select is(app.has_permission('a3940000-0000-4000-8000-00000000000a', 'agenda.waive_late_cancel'),
  true, 'o administrador pode dar o perdão a outros perfis');
select lives_ok(pg_temp.cancel_sql('s12', 'patient',
    ', late_cancel_waived_by = ''39400000-0000-4000-8000-000000000001'', late_cancel_waiver_note = ''Chuva forte e estrada fechada'''),
  'perfil com a permissão perdoa, mesmo mandando outro autor');
select is(pg_temp.late('s12'), 'false', 'perdoado pelo perfil comum: sem perda');
select is(pg_temp.col('s12', 'late_cancel_waived_by'), '39400000-0000-4000-8000-000000000004',
  'quem perdoou é quem estava logado, nunca o que a tela mandou');

-- ---------------------------------------------------------------------------
-- Motivos de sistema nunca perdem e não pedem "quem pediu"
-- ---------------------------------------------------------------------------
select pg_temp.act_as('01');
select lives_ok(
  format('select public.cancel_sale(%L, %L, null)', 'a3940000-0000-4000-8000-00000000000a',
    '5a394000-0000-4000-8000-0000000000c4'),
  'cancelar a venda desmarca o atendimento sem pedir "quem pediu"');
select is(pg_temp.col('y1', 'status'), 'cancelled', 'o atendimento da venda cancelada ficou Desmarcado');
select is(pg_temp.late('y1'), 'false', 'motivo de sistema "Venda cancelada" nunca perde (a 2 h da consulta)');
select lives_ok(
  format('select public.archive_patient_cancelling(%L, %L, (select updated_at from public.patients where id = %L), 1, null)',
    'a3940000-0000-4000-8000-00000000000a', 'f3940000-0000-4000-8000-0000000000a6',
    'f3940000-0000-4000-8000-0000000000a6'),
  'excluir o paciente desmarca os atendimentos sem pedir "quem pediu"');
select is(pg_temp.late('z1'), 'false', 'motivo de sistema "Paciente excluído" nunca perde (a 2 h da consulta)');

-- ---------------------------------------------------------------------------
-- A sessão usada: conta o desmarcado fora do prazo e não conta o dentro do prazo
-- ---------------------------------------------------------------------------
-- S1: k1 realizada, k2 (a 5 h) e k3 agendadas. Antes de k2 ser desmarcada: 1 usada, 2 agendadas.
select is(
  (select consumed::text || ',' || scheduled || ',' || remaining || ',' || unscheduled
     from public.sale_balances('a3940000-0000-4000-8000-00000000000a', array['5a394000-0000-4000-8000-0000000000c1']::uuid[])),
  '1,2,2,0', 'saldo de S1 antes: 1 usada, 2 agendadas, restam 2');
select is(pg_temp.q($$ select public.patient_summary('a3940000-0000-4000-8000-00000000000a',
    'f3940000-0000-4000-8000-0000000000a1') #>> '{sales,0,remaining}' $$),
  '2', 'ficha do paciente antes: restam 2 sessões');
select lives_ok(pg_temp.cancel_sql('k2', 'patient'), 'paciente desmarca a sessão 2 do pacote a 5 h');
select is(pg_temp.late('k2'), 'true', 'a sessão do pacote foi desmarcada fora do prazo');
select is(
  (select consumed::text || ',' || scheduled || ',' || remaining || ',' || unscheduled
     from public.sale_balances('a3940000-0000-4000-8000-00000000000a', array['5a394000-0000-4000-8000-0000000000c1']::uuid[])),
  '2,1,1,0', 'saldo de S1 depois: a perdida conta como usada (2 usadas, 1 agendada, resta 1)');
select is(pg_temp.q($$ select public.patient_summary('a3940000-0000-4000-8000-00000000000a',
    'f3940000-0000-4000-8000-0000000000a1') #>> '{sales,0,remaining}' $$),
  '1', 'ficha do paciente depois: resta 1 sessão');
select is(
  (select string_agg(appointment_id::text || ':' || session_number, ',' order by session_number)
     from public.session_numbers('a3940000-0000-4000-8000-00000000000a',
       array[pg_temp.id('k1'), pg_temp.id('k2'), pg_temp.id('k3')])),
  pg_temp.id('k1') || ':1,' || pg_temp.id('k2') || ':2,' || pg_temp.id('k3') || ':3',
  'a sessão perdida mantém o número 2 e a seguinte é a 3');
select is(pg_temp.charge('k2'), '2000,pending', 'cobrança por atendimento da sessão perdida continua');
select throws_ok(
  $$ select pg_temp.mk('k4', 300, 'package', 'c1') $$,
  '23514', 'sale_exhausted', 'a sessão perdida ocupa a vaga do pacote: a quarta é recusada');

-- S2: a desmarcada dentro do prazo não conta e libera a sessão.
select lives_ok(pg_temp.cancel_sql('m1', 'patient'), 'paciente desmarca a única sessão do pacote a 30 h');
select is(pg_temp.late('m1'), 'false', 'dentro do prazo: sem perda');
select is(
  (select consumed::text || ',' || scheduled || ',' || remaining || ',' || unscheduled
     from public.sale_balances('a3940000-0000-4000-8000-00000000000a', array['5a394000-0000-4000-8000-0000000000c2']::uuid[])),
  '0,0,1,1', 'saldo de S2: a desmarcada dentro do prazo não conta');
select is(
  (select count(*)::int from public.session_numbers('a3940000-0000-4000-8000-00000000000a', array[pg_temp.id('m1')])),
  0, 'dentro do prazo: a desmarcada não recebe número de sessão');
select is(pg_temp.charge('m1'), '', 'dentro do prazo: a cobrança por atendimento some');
select lives_ok($$ select pg_temp.mk('m2', 100, 'package', 'c2', p_patient => 'a2') $$,
  'a sessão liberada pode ser marcada de novo');
-- Pacote de saldo exato (S5, 1 sessão, só x1 a 5 h): remarcar fora do prazo deixaria a original
-- ocupando a vaga e a nova seria a segunda, então a trava da venda recusa e nada muda.
select throws_ok(pg_temp.resched('x1', 400, 'patient'), '23514', 'sale_exhausted',
  'pacote de saldo exato: remarcar fora do prazo é recusado');
select is(pg_temp.col('x1', 'status') || ',' || (select count(*)::int from public.appointments
    where starts_at = now() + interval '400 hours'), 'scheduled,0', 'a recusa do pacote exato não mexeu em nada');

-- ---------------------------------------------------------------------------
-- O horário da marcação perdida fica livre (sala de 1 vaga e turma da 1.18)
-- ---------------------------------------------------------------------------
select lives_ok(pg_temp.cancel_sql('rm', 'patient'), 'paciente desmarca fora do prazo o atendimento da sala de 1 vaga');
select is(pg_temp.late('rm'), 'true', 'a marcação da sala ficou "fora do prazo"');
select lives_ok($$ select pg_temp.mk('rm2', 5, p_patient => 'a2', p_room => 'a1') $$,
  'outra marcação no mesmo horário e na mesma sala passa: o horário perdido está livre');
-- Aluno de turma: a regra vale para cada aluno, os outros não são tocados.
select lives_ok(pg_temp.cancel_sql('g1', 'patient'), 'aluno 1 da turma desmarca a 3 h');
select is(pg_temp.late('g1'), 'true', 'aluno de turma: perde a sessão como qualquer paciente');
select is(pg_temp.late('g2'), 'false', 'o outro aluno da turma não é tocado');
select is(pg_temp.charge('g1'), '3000,pending', 'aluno de turma: a cobrança avulsa continua');
select lives_ok($$ select pg_temp.mk('g3', 3, p_patient => 'a3', p_service => 'a2', p_room => 'a2') $$,
  'a vaga do aluno que perdeu a sessão volta para a turma (2 de 2 sem o desmarcado)');

-- ---------------------------------------------------------------------------
-- Remarcar: public.reschedule_appointment e a trava da hora direta
-- ---------------------------------------------------------------------------
-- Paciente, a 5 h (fora do prazo): a original perde e a nova é outra sessão.
select lives_ok(pg_temp.resched('r1', 250, 'patient'), 'paciente remarca fora do prazo pela função');
select is(pg_temp.col('r1', 'status') || ',' || pg_temp.late('r1'), 'cancelled,true',
  'a original ficou Desmarcada fora do prazo (sessão usada)');
select is(pg_temp.charge('r1'), '6000,pending', 'a cobrança da original continua');
select is(
  pg_temp.q($$ select (a.status = 'scheduled' and a.professional_user_id = '39400000-0000-4000-8000-000000000002'
                       and a.service_id = 'e3940000-0000-4000-8000-0000000000a1'
                       and a.charge_kind = 'single' and a.late_cancel = false
                       and (select p.price_cents from public.appointment_prices(
                              'a3940000-0000-4000-8000-00000000000a', array[a.id]) p) = 6000)::text
                from public.appointments a
               where a.patient_id = 'f3940000-0000-4000-8000-0000000000a1' and a.id <> pg_temp.id('r1')
                 and a.starts_at = now() + interval '250 hours' $$),
  'true', 'nasce outra marcação Agendada, com o mesmo serviço, profissional e cobrança');
select is(
  pg_temp.q($$ select count(*)::text from public.finance_entries e
                 join public.appointments a on a.id = e.appointment_id
                where a.starts_at = now() + interval '250 hours' and e.status = 'pending' and e.amount_cents = 6000 $$),
  '1', 'a nova sessão tem a própria cobrança de 60,00 €');
select is(
  pg_temp.q($$ select notes from public.appointments
                where patient_id = 'f3940000-0000-4000-8000-0000000000a1' and starts_at = now() + interval '250 hours' $$),
  'Trazer os exames', 'a observação da original vai para a marcação nova');

-- Clínica pediu: só move, sem perda e sem outra marcação.
select lives_ok(pg_temp.resched('r2', 260, 'clinic'), 'a clínica remarca pela função');
select is(pg_temp.late('r2') || ',' || pg_temp.col('r2', 'status') || ',' ||
          (select count(*)::int from public.appointments where starts_at = now() + interval '260 hours'),
  'false,scheduled,1', 'a pedido da clínica: a mesma marcação só se move');

-- Paciente, mas dentro do prazo (a 30 h): só move.
select lives_ok(pg_temp.resched('r3', 270, 'patient'), 'paciente remarca dentro do prazo');
select is(pg_temp.late('r3') || ',' || pg_temp.col('r3', 'status') || ',' ||
          (select count(*)::int from public.appointments where starts_at = now() + interval '270 hours'),
  'false,scheduled,1', 'dentro do prazo: só move, sem perda e sem marcação nova');

-- Perdão do administrador na remarcação.
select lives_ok(pg_temp.resched('r4', 280, 'patient', 'Paciente com internação urgente'),
  'o administrador perdoa na remarcação');
select is(pg_temp.late('r4') || ',' || pg_temp.col('r4', 'status') || ',' ||
          (select count(*)::int from public.appointments where starts_at = now() + interval '280 hours'),
  'false,scheduled,1', 'remarcação perdoada: só move');
select is(pg_temp.col('r4', 'late_cancel_waived_by'), '39400000-0000-4000-8000-000000000001',
  'remarcação perdoada: o banco grava quem perdoou');
select is(pg_temp.col('r4', 'late_cancel_waiver_note'), 'Paciente com internação urgente',
  'remarcação perdoada: a justificativa fica gravada');
select lives_ok($$ update public.appointments set status = 'done' where id = pg_temp.id('r4') $$,
  'a marcação perdoada pode ser realizada');
select is(pg_temp.col('r4', 'late_cancel_waiver_note'), 'Paciente com internação urgente',
  'o perdão da remarcação não some quando a situação muda para Realizado');
select is(pg_temp.q(format('select (late_cancel_waived_by is null)::text from public.appointments where id = %L',
    pg_temp.id('r3'))), 'true',
  'remarcação sem perdão não grava perdoador');

-- Sem a permissão de perdoar (perfil comum dono da marcação) a função recusa.
select pg_temp.act_as('02');
select throws_ok(pg_temp.resched('r5', 290, 'patient', 'Paciente com internação urgente'),
  '42501', 'waive_not_allowed', 'perdão na remarcação sem a permissão é recusado');
select is(pg_temp.col('r5', 'status'), 'scheduled', 'a marcação recusada não mudou');

-- Perfil que edita mas não cria (04): remarcar fora do prazo cria outra marcação, então exige agenda.create.
select pg_temp.act_as('04');
select throws_ok(pg_temp.resched('r10', 320, 'patient'), '42501', 'forbidden',
  'quem edita mas não cria não gera a marcação nova pela remarcação');
select is(pg_temp.col('r10', 'status') || ',' || (select count(*)::int from public.appointments
    where starts_at = now() + interval '320 hours'), 'scheduled,0', 'a recusa não mexeu em nada');

-- Perfil que cria só os seus (08): a marcação nova só pode ser dele, como na política de inserção.
select pg_temp.act_as('08');
select throws_ok(pg_temp.resched('r11', 330, 'patient'), '42501', 'forbidden',
  'quem cria só os seus não gera marcação nova para outro profissional pela remarcação');
select is(pg_temp.col('r11', 'status') || ',' || (select count(*)::int from public.appointments
    where starts_at = now() + interval '330 hours'), 'scheduled,0', 'a recusa do alcance own não mexeu em nada');
select lives_ok(format('select public.reschedule_appointment(%L, %L, now() + interval ''340 hours'', %L, null, ''patient'', null, %L, %L)',
    'a3940000-0000-4000-8000-00000000000a', pg_temp.id('r12'), '39400000-0000-4000-8000-000000000008',
    (select a.updated_at from public.appointments a where a.id = pg_temp.id('r12')), pg_temp.reason('Outro')),
  'quem cria só os seus remarca para si mesmo');
select pg_temp.act_as('01');


select pg_temp.act_as('07');
select throws_ok(pg_temp.resched('r8', 300, 'clinic'), '42501', null,
  'quem só vê a agenda não remarca pela função');

select pg_temp.act_as('01');
select ok(
  pg_temp.code(pg_temp.resched('r9', 310, 'clinic', null, 'a3940000-0000-4000-8000-00000000000a', '2000-01-01T00:00:00Z'))
    not in ('ok', '42883'), 'versão velha do atendimento é recusada (p_expected_updated_at)');
select is(pg_temp.col('r9', 'status') || ',' || pg_temp.q(format(
    'select (starts_at = now() + interval ''5 hours'')::text from public.appointments where id = %L', pg_temp.id('r9'))),
  'scheduled,true', 'a recusa por versão velha não mexeu na marcação');

-- Mudar a hora por fora da função: dentro da janela é recusado; fora dela passa.
select throws_ok(
  $$ update public.appointments set starts_at = starts_at + interval '1 hour' where id = pg_temp.id('r6') $$,
  '23514', 'late_reschedule_needs_choice', 'mudar a hora direto dentro da janela do prazo é recusado');
select is(pg_temp.q(format('select (starts_at = now() + interval ''5 hours'')::text from public.appointments where id = %L',
    pg_temp.id('r6'))), 'true', 'a hora não mudou');
select lives_ok(
  $$ update public.appointments set starts_at = starts_at + interval '10 hours' where id = pg_temp.id('r7') $$,
  'mudar a hora direto fora da janela segue como hoje');

-- Trocar a situação junto com a hora (ou em dois passos) não contorna a pergunta "quem pediu".
select throws_ok(pg_temp.set_sql('t1', 'status = ''done'', starts_at = now() + interval ''400 hours'''),
  '23514', 'late_reschedule_needs_choice', 'Agendado -> Realizado com hora nova, dentro da janela, é recusado');
select throws_ok(pg_temp.cancel_sql('t2', 'clinic', ', starts_at = now() + interval ''400 hours'''),
  '23514', 'late_reschedule_needs_choice', 'Agendado -> Desmarcado com hora nova, dentro da janela, é recusado');

select lives_ok(pg_temp.set_sql('t3', 'status = ''done'''), 'marcar Realizado sem mudar a hora segue como hoje');
select throws_ok(pg_temp.set_sql('t3', 'starts_at = now() + interval ''400 hours'''),
  '23514', 'late_reschedule_needs_choice', 'dois passos: Realizado dentro da janela não vai para uma hora futura');
select throws_ok(pg_temp.set_sql('t3', 'status = ''scheduled'', starts_at = now() + interval ''400 hours'''),
  '23514', 'late_reschedule_needs_choice', 'dois passos: voltar a Agendado já com outra hora futura é recusado');

select lives_ok(pg_temp.cancel_sql('t4', 'patient'), 't4 desmarcada fora do prazo, sem mudar a hora');
select throws_ok(pg_temp.set_sql('t4', 'starts_at = now() + interval ''400 hours'''),
  '23514', 'late_reschedule_needs_choice', 'dois passos: Desmarcado dentro da janela não vai para uma hora futura');
select throws_ok(pg_temp.set_sql('t4', 'status = ''scheduled'', starts_at = now() + interval ''400 hours'''),
  '23514', 'late_reschedule_needs_choice', 'dois passos: reativar a desmarcada já com outra hora futura é recusado');

select lives_ok(pg_temp.set_sql('t5', 'status = ''done'''), 't5 (há 3 dias) marcada Realizada');
select lives_ok(pg_temp.set_sql('t5', 'starts_at = starts_at + interval ''1 hour'''),
  'corrigir a hora de um Realizado, ainda no passado, segue como hoje');

select lives_ok(pg_temp.set_sql('t6', 'status = ''done'', starts_at = now() + interval ''400 hours'''),
  'fora da janela, situação e hora juntas seguem como hoje');

-- ---------------------------------------------------------------------------
-- Prazo 0 desliga a perda (quem muda o prazo: perfil só de horários)
-- ---------------------------------------------------------------------------
select pg_temp.act_as('06');
select lives_ok($$ select public.set_cancel_deadline('a3940000-0000-4000-8000-00000000000a', 0) $$,
  'prazo 0 é aceito (ninguém perde)');
select pg_temp.act_as('01');
select lives_ok(pg_temp.cancel_sql('s15', 'patient'), 'paciente desmarca a 5 h com o prazo em 0');
select is(pg_temp.late('s15'), 'false', 'prazo 0: nunca perde');

-- ---------------------------------------------------------------------------
-- Isolamento A x B (B tem o próprio prazo: 24 h, mesmo com o de A em 0)
-- ---------------------------------------------------------------------------
select pg_temp.act_as('05');
select is(pg_temp.q($$ select count(*)::text from public.org_settings
   where organization_id = 'a3940000-0000-4000-8000-00000000000a' $$),
  '0', 'a clínica B não lê o prazo da A');
select is(pg_temp.q($$ select cancel_deadline_hours::text from public.org_settings
   where organization_id = 'b3940000-0000-4000-8000-00000000000b' $$),
  '24', 'a clínica B tem o próprio prazo: 24 h');
select throws_ok(
  $$ select public.set_cancel_deadline('a3940000-0000-4000-8000-00000000000a', 1) $$,
  '42501', 'forbidden', 'B não muda o prazo de A passando o p_org dela');
select is(pg_temp.q($$ select count(*)::text from public.appointments
   where organization_id = 'a3940000-0000-4000-8000-00000000000a' $$),
  '0', 'B não lê os atendimentos de A');
select lives_ok(
  format('update public.appointments set status = ''cancelled'' where id = %L', pg_temp.id('iso')),
  'B tentando desmarcar o atendimento de A: a RLS esconde a linha, sem efeito');
select throws_ok(
  format('select public.set_appointment_status(%L, %L, ''cancelled'', %L, null, ''clinic'', null)',
    'b3940000-0000-4000-8000-00000000000b', pg_temp.id('iso'), pg_temp.reason('Outro', 'b')),
  '22023', 'appointment_not_found', 'B não desmarca o atendimento de A passando o p_org dela');
select throws_ok(pg_temp.resched('iso', 300, 'clinic', null, 'a3940000-0000-4000-8000-00000000000a'),
  '42501', null, 'B não remarca o atendimento de A pela função (p_org de A)');
select ok(pg_temp.code(pg_temp.resched('iso', 300, 'clinic', null, 'b3940000-0000-4000-8000-00000000000b'))
    in ('22023', '42501', 'P0002'), 'B não remarca o atendimento de A pela função (p_org de B)');
-- B desmarca o dela: o prazo de A em 0 não vale para B.
select lives_ok(
  format('update public.appointments set status = ''cancelled'', status_reason_id = %L, cancel_requested_by = ''patient'' where id = %L',
    pg_temp.reason('Outro', 'b'), 'aa394000-0000-4000-8000-0000000000bb'),
  'B desmarca o atendimento dela como paciente, a 5 h');
select is(pg_temp.q($$ select late_cancel::text from public.appointments
   where id = 'aa394000-0000-4000-8000-0000000000bb' $$),
  'true', 'o prazo de B (24 h) vale para B, mesmo com o de A em 0');

select pg_temp.act_as('01');
select throws_ok(
  $$ select public.set_cancel_deadline('b3940000-0000-4000-8000-00000000000b', 1) $$,
  '42501', 'forbidden', 'A não muda o prazo de B passando o p_org dela');
select is(pg_temp.col('iso', 'status') || ',' || pg_temp.late('iso'), 'scheduled,false',
  'o atendimento de A que B tentou mexer continua Agendado');
select lives_ok($$ select public.set_cancel_deadline('a3940000-0000-4000-8000-00000000000a', 24) $$,
  'o administrador de A devolve o prazo a 24 h');

reset role;

-- ===========================================================================
-- Como postgres: a regra de sessão usada, o registro do prazo e o agente de IA
-- ===========================================================================
select is(
  pg_temp.q(format($q$ select string_agg(a.id::text || ':' || app.appointment_uses_session(a)::text, ',' order by a.id)
     from public.appointments a where a.id in (%L, %L, %L, %L) $q$,
    pg_temp.id('k1'), pg_temp.id('k2'), pg_temp.id('k3'), pg_temp.id('s2'))),
  (select string_agg(v.id::text || ':' || v.uses, ',' order by v.id)
     from (values (pg_temp.id('k1'), 'true'), (pg_temp.id('k2'), 'true'),
                  (pg_temp.id('k3'), 'false'), (pg_temp.id('s2'), 'false')) as v(id, uses)),
  'app.appointment_uses_session: realizada e perdida contam; agendada e desmarcada dentro do prazo não');

select cmp_ok(
  (select count(*)::int from app.audit_log l
    where l.organization_id = 'a3940000-0000-4000-8000-00000000000a'
      and l.entity = 'public.org_settings' and l.action = 'update'
      and l.actor_user_id = '39400000-0000-4000-8000-000000000006'),
  '>=', 1, 'a mudança do prazo fica no registro de atividades, com quem mudou');

-- Agente de IA (sem pessoa logada) segue a regra: precisa dizer quem pediu e nunca perdoa.
select set_config('request.jwt.claims', '', true);
select app.set_audit_context('ai_agent', null, null);
select throws_ok(pg_temp.cancel_sql('ag1', null), '23514', 'cancel_requester_required',
  'o agente de IA também precisa dizer quem pediu');
select lives_ok(pg_temp.cancel_sql('ag1', 'patient'), 'o agente desmarca como pedido do paciente');
select is(pg_temp.late('ag1'), 'true', 'o agente desmarcando a 5 h: a perda vale');
select throws_ok(pg_temp.cancel_sql('ag2', 'patient', ', late_cancel_waiver_note = ''Paciente avisou a doença'''),
  '42501', 'waive_not_allowed', 'o agente de IA nunca perdoa');

select * from finish();
rollback;
