-- Tarefa 1.48 (ORDENS 43 a 46): horário bloqueado, fora do horário e dia fechado recusam no banco.
-- Feriado e profissional ocupado só avisam (ficam na tela). Tudo em begin/rollback; prefixo 652.
-- Clínica A e B em Lisboa (janeiro = UTC). 04/01/2027 é segunda, 09/01 sábado. C sem horário cadastrado.
begin;
select plan(34);

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a6520000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-652-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('b6520000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-652-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30),
  ('c6520000-0000-4000-8000-00000000000c', 'Clínica C', 'teste-652-c', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-652-%';

insert into auth.users (id, email)
select ('65200000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste652.local'
  from unnest(array['01','02','03','04','05']) as n;

-- Perfil que marca na equipe toda mas só vê a própria agenda.
insert into public.roles (id, organization_id, name) values
  ('c6520000-0000-4000-8000-000000000012', 'a6520000-0000-4000-8000-00000000000a', 'Marca sem ver');
insert into public.role_permissions (role_id, organization_id, permission_key, scope)
values
  ('c6520000-0000-4000-8000-000000000012', 'a6520000-0000-4000-8000-00000000000a', 'agenda.view', 'own'),
  ('c6520000-0000-4000-8000-000000000012', 'a6520000-0000-4000-8000-00000000000a', 'agenda.create', 'team'),
  ('c6520000-0000-4000-8000-000000000012', 'a6520000-0000-4000-8000-00000000000a', 'patients.view', 'team');

-- 01 admin de A; 02 profissional sem horário próprio (também na B); 03 profissional com horário próprio
-- (segunda 07-20 e sábado 09-12); 04 profissional da C; 05 marca sem ver a agenda alheia.
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, ('65200000-0000-4000-8000-0000000000' || v.n)::uuid, v.kind, 'active',
       coalesce(v.role_id, (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name))
  from (values
    ('a6520000-0000-4000-8000-00000000000a'::uuid, '01', 'administrative', 'Administrador(a)', null::uuid),
    ('a6520000-0000-4000-8000-00000000000a'::uuid, '02', 'health_professional', 'Profissional', null),
    ('b6520000-0000-4000-8000-00000000000b'::uuid, '02', 'health_professional', 'Profissional', null),
    ('a6520000-0000-4000-8000-00000000000a'::uuid, '03', 'health_professional', 'Profissional', null),
    ('c6520000-0000-4000-8000-00000000000c'::uuid, '04', 'health_professional', 'Profissional', null),
    ('a6520000-0000-4000-8000-00000000000a'::uuid, '05', 'administrative', null, 'c6520000-0000-4000-8000-000000000012'::uuid)
  ) as v(org, n, kind, role_name, role_id);

-- A e B: segunda a sexta 08-18; sábado e domingo fechados. C: sem nenhuma linha.
delete from public.business_hours where organization_id in (select id from public.organizations where slug like 'teste-652-%');
insert into public.business_hours (organization_id, weekday, is_open, opens_at, closes_at)
select o.id, d, d <= 5, case when d <= 5 then time '08:00' end, case when d <= 5 then time '18:00' end
  from public.organizations o, generate_series(1, 7) d where o.slug in ('teste-652-a', 'teste-652-b');

insert into public.professional_schedules (organization_id, user_id)
values ('a6520000-0000-4000-8000-00000000000a', '65200000-0000-4000-8000-000000000003');
insert into public.professional_hours (organization_id, user_id, weekday, opens_at, closes_at) values
  ('a6520000-0000-4000-8000-00000000000a', '65200000-0000-4000-8000-000000000003', 1, '07:00', '20:00'),
  ('a6520000-0000-4000-8000-00000000000a', '65200000-0000-4000-8000-000000000003', 6, '09:00', '12:00');

insert into public.patients (id, organization_id, full_name) values
  ('f6520000-0000-4000-8000-0000000000a1', 'a6520000-0000-4000-8000-00000000000a', 'Paciente A'),
  ('f6520000-0000-4000-8000-0000000000c1', 'c6520000-0000-4000-8000-00000000000c', 'Paciente C');
insert into public.services (id, organization_id, name, duration_min, sells_single, single_price_cents) values
  ('e6520000-0000-4000-8000-0000000000a1', 'a6520000-0000-4000-8000-00000000000a', 'Fisio', 60, true, 5000),
  ('e6520000-0000-4000-8000-0000000000c1', 'c6520000-0000-4000-8000-00000000000c', 'Fisio', 60, true, 5000);

-- Atendimento antigo do 02 num sábado, gravado ANTES da regra existir para ele (gatilho desligado aqui).
alter table public.appointments disable trigger appointments_slot;
insert into public.appointments (id, organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, price_cents) values
  ('aa652000-0000-4000-8000-0000000000a1', 'a6520000-0000-4000-8000-00000000000a',
   'f6520000-0000-4000-8000-0000000000a1', 'e6520000-0000-4000-8000-0000000000a1',
   '65200000-0000-4000-8000-000000000002', '2027-01-09 10:00+00', 60, 'single', 5000);
alter table public.appointments enable trigger appointments_slot;

-- Bloqueio do 02 na A (segunda 12-13) e do mesmo 02 na B (segunda 14-15, não vale na A).
insert into public.agenda_blocks (organization_id, professional_user_id, starts_at, ends_at, reason) values
  ('a6520000-0000-4000-8000-00000000000a', '65200000-0000-4000-8000-000000000002',
   '2027-01-04 12:00+00', '2027-01-04 13:00+00', 'Almoço'),
  ('b6520000-0000-4000-8000-00000000000b', '65200000-0000-4000-8000-000000000002',
   '2027-01-04 14:00+00', '2027-01-04 15:00+00', 'Outra clínica');

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '65200000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.book(p_prof text, p_start timestamptz, p_dur int default 60, p_org text default 'a') returns text
language sql as $$
  select format($q$insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
      starts_at, duration_min, charge_kind, price_cents) values (%L, %L, %L, %L, %L, %s, 'single', 5000)$q$,
    p_org || '6520000-0000-4000-8000-00000000000' || p_org,
    'f6520000-0000-4000-8000-0000000000' || p_org || '1',
    'e6520000-0000-4000-8000-0000000000' || p_org || '1',
    '65200000-0000-4000-8000-0000000000' || p_prof, p_start, p_dur)
$$;
grant execute on function pg_temp.act_as(text), pg_temp.book(text, timestamptz, int, text) to authenticated, service_role;

select has_trigger('public', 'appointments', 'appointments_slot', 'há a trava no atendimento');
select has_trigger('public', 'agenda_blocks', 'agenda_blocks_slot_lock', 'há a trava por profissional no bloqueio');

-- Bloqueio
select throws_ok(pg_temp.book('02', '2027-01-04 12:30+00'), '23514', 'slot_blocked', 'bloqueio recusa (papel confiável)');
select lives_ok(pg_temp.book('02', '2027-01-04 11:00+00'), 'encostar no começo do bloqueio vale');
select lives_ok(pg_temp.book('02', '2027-01-04 13:00+00'), 'encostar no fim do bloqueio vale');
select lives_ok(pg_temp.book('02', '2027-01-04 14:00+00'), 'bloqueio da clínica B não recusa na A');

-- Fora do horário da clínica (sem horário próprio)
select throws_ok(pg_temp.book('02', '2027-01-05 07:30+00'), '23514', 'outside_clinic_hours', 'antes de abrir');
select throws_ok(pg_temp.book('02', '2027-01-05 17:30+00'), '23514', 'outside_clinic_hours', 'passa do fechamento');
select throws_ok(pg_temp.book('02', '2027-01-05 23:30+00'), '23514', 'outside_clinic_hours', 'atravessa a meia-noite');
select lives_ok(pg_temp.book('02', '2027-01-05 17:00+00'), 'encostado no fim do expediente vale');

-- Dia fechado recusa todos (ORDENS 45)
select throws_ok(pg_temp.book('02', '2027-01-09 09:00+00'), '23514', 'clinic_closed_day', 'sábado fechado');
select throws_ok(pg_temp.book('03', '2027-01-09 09:00+00'), '23514', 'clinic_closed_day',
  'sábado fechado recusa quem tem horário próprio de sábado');

-- Horário próprio em dia aberto: vale só o do profissional
select lives_ok(pg_temp.book('03', '2027-01-04 19:00+00'), 'fora do horário da clínica, dentro do próprio');
select throws_ok(pg_temp.book('03', '2027-01-04 20:00+00'), '23514', 'outside_professional_hours', 'fora do próprio (1.45)');

-- Só avisam: ocupado (ORDENS 46) e feriado (ORDENS 44, 01/01/2027 é sexta)
select lives_ok(pg_temp.book('02', '2027-01-04 11:00+00'), 'profissional ocupado não é do banco');
select lives_ok(pg_temp.book('02', '2027-01-01 10:00+00'), 'feriado não é do banco');

-- Clínica sem horário cadastrado não recusa tudo
select lives_ok(pg_temp.book('04', '2027-01-09 03:00+00', 60, 'c'), 'sem horário cadastrado: segue');

-- Mudança de hora em Lisboa (domingo aberto só para este trecho)
update public.business_hours set is_open = true, opens_at = '08:00', closes_at = '18:00'
 where organization_id = 'a6520000-0000-4000-8000-00000000000a' and weekday = 7;
select lives_ok(pg_temp.book('02', '2027-03-28 07:00+00'), 'março: 07:00 UTC = 08:00 local');
select throws_ok(pg_temp.book('02', '2027-03-28 06:30+00'), '23514', 'outside_clinic_hours', 'março: 07:30 local');
select lives_ok(pg_temp.book('02', '2027-10-31 08:00+00'), 'outubro: 08:00 UTC = 08:00 local');
select throws_ok(pg_temp.book('02', '2027-10-31 07:30+00'), '23514', 'outside_clinic_hours', 'outubro: 07:30 local');

-- Atendimento antigo fora da regra: só recusa quando muda hora, duração ou profissional
select lives_ok($$update public.appointments set notes = 'x' where id = 'aa652000-0000-4000-8000-0000000000a1'$$,
  'mudar só a observação de um antigo vale');
select lives_ok($$update public.appointments set starts_at = starts_at, duration_min = duration_min
                   where id = 'aa652000-0000-4000-8000-0000000000a1'$$, 'regravar os mesmos valores vale');
select throws_ok($$update public.appointments set duration_min = 30 where id = 'aa652000-0000-4000-8000-0000000000a1'$$,
  '23514', 'clinic_closed_day', 'mudar a duração de um antigo recusa');
select lives_ok($$update public.appointments set status = 'cancelled', duration_min = 30,
                     status_reason = 'x', status_reason_id = (select id from public.appointment_status_reasons
                       where organization_id = 'a6520000-0000-4000-8000-00000000000a' and status = 'cancelled' limit 1)
                   where id = 'aa652000-0000-4000-8000-0000000000a1'$$, 'desmarcado não ocupa: não se confere');
select throws_ok($$update public.appointments set starts_at = '2027-01-04 12:00+00'
                    where professional_user_id = '65200000-0000-4000-8000-000000000002' and starts_at = '2027-01-05 17:00+00'$$,
  '23514', 'slot_blocked', 'arrastar para o bloqueio recusa');

-- service_role (a IA, 2.11b) também
set local role service_role;
select throws_ok(pg_temp.book('02', '2027-01-04 12:00+00'), '23514', 'slot_blocked', 'service_role também é recusado');
reset role;

-- Pessoa logada: quem vê a agenda do colega sabe o motivo; quem não vê só sabe que não dá
select pg_temp.act_as('01');
set local role authenticated;
select throws_ok(pg_temp.book('02', '2027-01-04 12:00+00'), '23514', 'slot_blocked', 'quem vê a equipe: motivo');
reset role;
select pg_temp.act_as('05');
set local role authenticated;
select throws_ok(pg_temp.book('02', '2027-01-04 12:00+00'), '23514', 'slot_unavailable', 'quem não vê: sem o motivo');
reset role;
select set_config('request.jwt.claims', '', true);

-- "Desta e das seguintes": 30 sessões, a 17.ª bloqueada, nenhuma muda
insert into public.appointments (organization_id, patient_id, service_id, professional_user_id,
    starts_at, duration_min, charge_kind, price_cents)
select 'a6520000-0000-4000-8000-00000000000a', 'f6520000-0000-4000-8000-0000000000a1',
       'e6520000-0000-4000-8000-0000000000a1', '65200000-0000-4000-8000-000000000002',
       timestamptz '2027-02-01 09:00+00' + make_interval(weeks => g), 60, 'single', 5000
  from generate_series(0, 29) g;
insert into public.agenda_blocks (organization_id, professional_user_id, starts_at, ends_at) values
  ('a6520000-0000-4000-8000-00000000000a', '65200000-0000-4000-8000-000000000002',
   timestamptz '2027-02-01 15:00+00' + interval '16 weeks', timestamptz '2027-02-01 16:00+00' + interval '16 weeks');
select throws_ok($$update public.appointments set starts_at = starts_at + interval '6 hours'
                    where organization_id = 'a6520000-0000-4000-8000-00000000000a' and starts_at >= '2027-02-01'
                      and starts_at < '2027-09-01' and extract(isodow from starts_at) = 1$$,
  '23514', 'slot_blocked', 'uma das 30 bloqueada: o comando inteiro falha');
select is((select count(*)::int from public.appointments
            where organization_id = 'a6520000-0000-4000-8000-00000000000a' and starts_at >= '2027-02-01'
              and starts_at < '2027-09-01' and (starts_at at time zone 'UTC')::time = '09:00'
              and extract(isodow from starts_at) = 1), 30, 'e nenhuma das 30 mudou');

select * from finish();
rollback;
