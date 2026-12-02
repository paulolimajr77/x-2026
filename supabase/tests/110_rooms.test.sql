-- Salas (public.rooms): leitura por membro ativo (a agenda precisa), escrita só com
-- clinic_settings.rooms_edit, sem delete (a sala é arquivada), capacidade 1–99 ou nula,
-- nome único entre as salas ATIVAS da clínica (sem diferenciar maiúsculas), isolamento A x B
-- e registro de atividades. Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(40);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres, sem usuário agindo)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a2000000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-110-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo'),
  ('b2000000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-110-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');

select app.seed_default_roles('a2000000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b2000000-0000-4000-8000-00000000000b');

insert into auth.users (id, email) values
  ('20000000-0000-4000-8000-000000000001', 'ua@teste110.local'),
  ('20000000-0000-4000-8000-000000000002', 'up@teste110.local'),
  ('20000000-0000-4000-8000-000000000003', 'ub@teste110.local');

insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org, v.usr, v.ctype, 'active',
       (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
  from (values
    ('a2000000-0000-4000-8000-00000000000a'::uuid, '20000000-0000-4000-8000-000000000001'::uuid, 'administrative',      'Administrador(a)'),
    ('a2000000-0000-4000-8000-00000000000a'::uuid, '20000000-0000-4000-8000-000000000002'::uuid, 'health_professional', 'Profissional'),
    ('b2000000-0000-4000-8000-00000000000b'::uuid, '20000000-0000-4000-8000-000000000003'::uuid, 'administrative',      'Administrador(a)')
  ) as v(org, usr, ctype, role_name);

-- ===========================================================================
-- Estrutura
-- ===========================================================================
select has_table('public', 'rooms', 'rooms existe');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.rooms'::regclass),
  'rooms tem RLS ligado'
);
select has_trigger('public', 'rooms', 'audit_row_change', 'rooms tem o gatilho de registro');
select has_trigger('public', 'rooms', 'zz_guard_immutable_keys', 'rooms tem a guarda de chaves');
select ok(
  exists (select 1 from pg_constraint
           where conrelid = 'public.rooms'::regclass and contype = 'u'
             and pg_get_constraintdef(oid) like 'UNIQUE (id, organization_id)'),
  'rooms tem unique (id, organization_id) para as chaves compostas da agenda'
);
select ok(
  has_table_privilege('authenticated', 'public.rooms', 'SELECT')
  and has_table_privilege('authenticated', 'public.rooms', 'INSERT')
  and has_table_privilege('authenticated', 'public.rooms', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.rooms', 'DELETE')
  and not has_table_privilege('anon', 'public.rooms', 'SELECT'),
  'authenticated lê, insere e atualiza, mas não apaga; anon nada'
);
select is(
  (select count(*)::int from public.rooms
    where organization_id in ('a2000000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-00000000000b')),
  0,
  'clínica nova começa sem salas'
);

-- ===========================================================================
-- Restrições de formato (como postgres)
-- ===========================================================================
select throws_ok(
  $$ insert into public.rooms (organization_id, name, capacity)
     values ('a2000000-0000-4000-8000-00000000000a', 'Zero', 0) $$,
  '23514', null, 'capacidade 0 viola'
);
select throws_ok(
  $$ insert into public.rooms (organization_id, name, capacity)
     values ('a2000000-0000-4000-8000-00000000000a', 'Cem', 100) $$,
  '23514', null, 'capacidade 100 viola'
);
select lives_ok(
  $$ insert into public.rooms (organization_id, name, capacity)
     values ('a2000000-0000-4000-8000-00000000000a', 'Noventa e nove', 99) $$,
  'capacidade 99 passa'
);
select lives_ok(
  $$ insert into public.rooms (organization_id, name, capacity)
     values ('a2000000-0000-4000-8000-00000000000a', 'Sem limite', null) $$,
  'capacidade nula (sem limite) passa'
);
select throws_ok(
  $$ insert into public.rooms (organization_id, name)
     values ('a2000000-0000-4000-8000-00000000000a', '') $$,
  '23514', null, 'nome vazio viola'
);
select throws_ok(
  $$ insert into public.rooms (organization_id, name)
     values ('a2000000-0000-4000-8000-00000000000a', repeat('x', 61)) $$,
  '23514', null, 'nome acima de 60 caracteres viola'
);
select throws_ok(
  $$ insert into public.rooms (organization_id, name, description)
     values ('a2000000-0000-4000-8000-00000000000a', 'Descrição longa', repeat('x', 201)) $$,
  '23514', null, 'descrição acima de 200 caracteres viola'
);
select throws_ok(
  $$ insert into public.rooms (organization_id, name, icon)
     values ('a2000000-0000-4000-8000-00000000000a', 'Ícone ruim', 'foguete') $$,
  '23514', null, 'ícone fora da lista viola'
);
select is(
  (select icon from public.rooms where name = 'Sem limite'),
  'default',
  'o ícone padrão é default'
);

-- Nome único entre as ativas
select lives_ok(
  $$ insert into public.rooms (organization_id, name)
     values ('a2000000-0000-4000-8000-00000000000a', 'Pilates') $$,
  'primeira sala Pilates passa'
);
select throws_ok(
  $$ insert into public.rooms (organization_id, name)
     values ('a2000000-0000-4000-8000-00000000000a', 'pilates') $$,
  '23505', null, 'mesmo nome ativo na mesma clínica (outra caixa) viola'
);
select lives_ok(
  $$ insert into public.rooms (organization_id, name)
     values ('b2000000-0000-4000-8000-00000000000b', 'Pilates') $$,
  'o mesmo nome na clínica B passa'
);
update public.rooms set archived_at = now()
 where organization_id = 'a2000000-0000-4000-8000-00000000000a' and name = 'Pilates';
select lives_ok(
  $$ insert into public.rooms (organization_id, name)
     values ('a2000000-0000-4000-8000-00000000000a', 'Pilates') $$,
  'o nome de uma sala arquivada pode ser reutilizado'
);
select throws_ok(
  $$ update public.rooms set archived_at = null
      where organization_id = 'a2000000-0000-4000-8000-00000000000a' and name = 'Pilates'
        and archived_at is not null $$,
  '23505', null, 'desarquivar com o nome já em uso por sala ativa viola'
);
select throws_ok(
  $$ update public.rooms set organization_id = 'b2000000-0000-4000-8000-00000000000b'
      where organization_id = 'a2000000-0000-4000-8000-00000000000a' and name = 'Sem limite' $$,
  'P0L02', 'immutable_key', 'a sala não muda de clínica'
);

-- ===========================================================================
-- Administrador de A: lê, cria, edita e arquiva em A; não escreve em B
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(
  (select count(*)::int from public.rooms where organization_id = 'b2000000-0000-4000-8000-00000000000b'),
  0,
  'Administrador de A não lê sala de B'
);
select lives_ok(
  $$ insert into public.rooms (organization_id, name, capacity)
     values ('a2000000-0000-4000-8000-00000000000a', 'Avaliação', 2) $$,
  'Administrador de A cria sala em A'
);
select throws_ok(
  $$ insert into public.rooms (organization_id, name)
     values ('b2000000-0000-4000-8000-00000000000b', 'Invasora') $$,
  '42501', null, 'Administrador de A não cria sala em B'
);
update public.rooms set capacity = 4
 where organization_id = 'a2000000-0000-4000-8000-00000000000a' and name = 'Avaliação';
select is(
  (select capacity from public.rooms where name = 'Avaliação'),
  4,
  'Administrador de A edita a sala de A'
);
update public.rooms set archived_at = now() where name = 'Avaliação';
select isnt(
  (select archived_at from public.rooms where name = 'Avaliação'), null,
  'Administrador de A arquiva a sala'
);
select throws_ok(
  $$ delete from public.rooms where organization_id = 'a2000000-0000-4000-8000-00000000000a' $$,
  '42501', null, 'ninguém apaga sala pelo app (arquiva)'
);
select throws_ok(
  $$ update public.rooms set organization_id = 'b2000000-0000-4000-8000-00000000000b'
      where organization_id = 'a2000000-0000-4000-8000-00000000000a' and name = 'Sem limite' $$,
  'P0L02', 'immutable_key', 'o Administrador não move a sala para outra clínica'
);
reset role;

-- ===========================================================================
-- Profissional de A (sem rooms_edit): lê, não escreve
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-4000-8000-000000000002","role":"authenticated"}';
select ok(
  (select count(*)::int from public.rooms where organization_id = 'a2000000-0000-4000-8000-00000000000a') >= 3,
  'Profissional de A lê as salas (a agenda precisa)'
);
select throws_ok(
  $$ insert into public.rooms (organization_id, name)
     values ('a2000000-0000-4000-8000-00000000000a', 'Do Profissional') $$,
  '42501', null, 'Profissional não insere sala'
);
select lives_ok(
  $$ update public.rooms set name = 'Invadida'
      where organization_id = 'a2000000-0000-4000-8000-00000000000a' and name = 'Sem limite' $$,
  'o update do Profissional não dá erro, só não encontra linha'
);
reset role;
select is(
  (select count(*)::int from public.rooms where name = 'Sem limite'
      and organization_id = 'a2000000-0000-4000-8000-00000000000a'),
  1,
  'Profissional não altera sala'
);

-- ===========================================================================
-- Isolamento: Administrador de B
-- ===========================================================================
set local role authenticated;
set local request.jwt.claims = '{"sub":"20000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is(
  (select count(*)::int from public.rooms where organization_id = 'a2000000-0000-4000-8000-00000000000a'),
  0,
  'membro de B não lê sala de A'
);
select is(
  (select count(*)::int from public.rooms), 1,
  'membro de B vê só a sala de B'
);
select lives_ok(
  $$ update public.rooms set capacity = 9
      where organization_id = 'a2000000-0000-4000-8000-00000000000a' $$,
  'o update de B sobre A não dá erro, só não encontra linha'
);
select throws_ok(
  $$ insert into public.rooms (organization_id, name)
     values ('a2000000-0000-4000-8000-00000000000a', 'De B em A') $$,
  '42501', null, 'membro de B não cria sala em A'
);
reset role;
select is(
  (select count(*)::int from public.rooms
    where organization_id = 'a2000000-0000-4000-8000-00000000000a' and capacity = 9),
  0,
  'membro de B não altera sala de A'
);

-- ===========================================================================
-- Registro de atividades
-- ===========================================================================
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.rooms' and action = 'update'
             and organization_id = 'a2000000-0000-4000-8000-00000000000a'
             and 'capacity' = any (changed_fields)
             and after ->> 'capacity' = '4'),
  'a edição da sala aparece em app.audit_log com antes e depois'
);
select ok(
  exists (select 1 from app.audit_log
           where entity = 'public.rooms' and action = 'insert'
             and organization_id = 'a2000000-0000-4000-8000-00000000000a'),
  'a criação da sala também é registrada'
);

select * from finish();
rollback;
