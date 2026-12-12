-- Cor e ícones novos da sala (tarefa 1.47, PR D): rooms.color (padrão 'petrol', só chaves da
-- paleta da agenda), rooms_icon_check com 20 ícones (os 8 antigos continuam válidos), a cor muda
-- por quem tem clinic_settings.rooms_edit, e a clínica B / o Profissional de A não a mudam.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(32);

insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a2200000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-422-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo'),
  ('b2200000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-422-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');

select app.seed_default_roles('a2200000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b2200000-0000-4000-8000-00000000000b');

insert into auth.users (id, email) values
  ('22000000-0000-4000-8000-000000000001', 'ua@teste422.local'),
  ('22000000-0000-4000-8000-000000000002', 'up@teste422.local'),
  ('22000000-0000-4000-8000-000000000003', 'ub@teste422.local');

insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, v.usr, v.ctype, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a2200000-0000-4000-8000-00000000000a'::uuid, '22000000-0000-4000-8000-000000000001'::uuid, 'administrative',      'Administrador(a)'),
    ('a2200000-0000-4000-8000-00000000000a'::uuid, '22000000-0000-4000-8000-000000000002'::uuid, 'health_professional', 'Profissional'),
    ('b2200000-0000-4000-8000-00000000000b'::uuid, '22000000-0000-4000-8000-000000000003'::uuid, 'administrative',      'Administrador(a)')
  ) as v(org, usr, ctype, role_name);

-- ===========================================================================
-- Cor: padrão e paleta (como postgres)
-- ===========================================================================
insert into public.rooms (organization_id, name)
values ('a2200000-0000-4000-8000-00000000000a', 'Cor padrão');
select is(
  (select color from public.rooms where name = 'Cor padrão'),
  'petrol',
  'sala nova nasce com a cor petrol'
);
select throws_ok(
  $$ insert into public.rooms (organization_id, name, color)
     values ('a2200000-0000-4000-8000-00000000000a', 'Cor violeta', 'violet') $$,
  '23514', null, 'cor fora da paleta (violet, só da IA) viola'
);
select lives_ok(
  $$ insert into public.rooms (organization_id, name, color)
     values ('a2200000-0000-4000-8000-00000000000a', 'Cor vinho', 'wine') $$,
  'cor da paleta (wine) passa'
);

-- ===========================================================================
-- Ícones: 12 novos aceitos, 8 antigos continuam válidos, inventado recusado
-- ===========================================================================
select lives_ok(
  format($$ insert into public.rooms (organization_id, name, icon)
            values ('a2200000-0000-4000-8000-00000000000a', %L, %L) $$, 'novo-' || i, i),
  'ícone novo ' || i || ' passa'
)
from unnest(array['massage','consult','kids','mind','bones','eye','dental','lab','video','group','office','beauty']) as i;

select lives_ok(
  format($$ insert into public.rooms (organization_id, name, icon)
            values ('a2200000-0000-4000-8000-00000000000a', %L, %L) $$, 'antigo-' || i, i),
  'ícone de hoje ' || i || ' continua válido'
)
from unnest(array['default','therapy','pilates','assessment','recovery','equipment','hydro','home_care']) as i;

select throws_ok(
  $$ insert into public.rooms (organization_id, name, icon)
     values ('a2200000-0000-4000-8000-00000000000a', 'Ícone ruim', 'foguete') $$,
  '23514', null, 'ícone inventado viola'
);

-- ===========================================================================
-- Administrador de A (rooms_edit): muda a cor (a cor não é chave imutável)
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"22000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok(
  $$ update public.rooms set color = 'green'
      where organization_id = 'a2200000-0000-4000-8000-00000000000a' and name = 'Cor vinho' $$,
  'Administrador de A muda a cor da sala de A'
);
select is(
  (select color from public.rooms where name = 'Cor vinho'),
  'green',
  'a cor mudou para green'
);
reset role;

-- ===========================================================================
-- Profissional de A (sem rooms_edit): lê, não muda a cor
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"22000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok(
  $$ update public.rooms set color = 'indigo'
      where organization_id = 'a2200000-0000-4000-8000-00000000000a' and name = 'Cor vinho' $$,
  'o update do Profissional não dá erro, só não encontra linha'
);
reset role;
select is(
  (select color from public.rooms where name = 'Cor vinho'),
  'green',
  'Profissional não muda a cor'
);

-- ===========================================================================
-- Isolamento: Administrador de B
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"22000000-0000-4000-8000-000000000003","role":"authenticated"}';
select lives_ok(
  $$ update public.rooms set color = 'indigo'
      where organization_id = 'a2200000-0000-4000-8000-00000000000a' $$,
  'o update de B sobre A não dá erro, só não encontra linha'
);
select throws_ok(
  $$ insert into public.rooms (organization_id, name, color)
     values ('a2200000-0000-4000-8000-00000000000a', 'De B em A', 'red') $$,
  '42501', null, 'membro de B não cria sala em A'
);
reset role;
select is(
  (select count(*)::int from public.rooms
    where organization_id = 'a2200000-0000-4000-8000-00000000000a' and color = 'indigo'),
  0,
  'membro de B não muda a cor de sala de A'
);

-- ===========================================================================
-- Registro de atividades
-- ===========================================================================
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.rooms' and action = 'update'
             and organization_id = 'a2200000-0000-4000-8000-00000000000a'
             and 'color' = any (changed_fields)
             and after ->> 'color' = 'green'),
  'a troca de cor aparece em app.audit_log com antes e depois'
);

select * from finish();
rollback;
