-- Perfil de acesso com "Para quem é" (1.7b): o público do perfil, o gatilho do vínculo, o
-- save_role novo, a semeadura, o retroativo e o isolamento A x B.
-- Tudo em begin/rollback; UUIDs fixos deste teste.
begin;
select plan(47);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres)
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a1650000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-165-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 20),
  ('b1650000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-165-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 20),
  ('c1650000-0000-4000-8000-00000000000c', 'Clínica C', 'teste-165-c', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 20),
  ('d1650000-0000-4000-8000-00000000000d', 'Clínica D', 'teste-165-d', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 20),
  ('e1650000-0000-4000-8000-00000000000e', 'Clínica E', 'teste-165-e', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 20);
select app.seed_default_roles('a1650000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b1650000-0000-4000-8000-00000000000b');
select app.seed_default_roles('c1650000-0000-4000-8000-00000000000c');
select app.seed_default_roles('d1650000-0000-4000-8000-00000000000d');

insert into auth.users (id, email, email_confirmed_at)
select ('16500000-0000-4000-8000-00000000000' || n)::uuid, 'p' || n || '@teste165.local', now()
  from generate_series(1, 9) n;

insert into public.roles (id, organization_id, name, audience) values
  ('c1650000-0000-4000-8000-000000000001', 'a1650000-0000-4000-8000-00000000000a', 'Recepção', 'administrative'),
  ('c1650000-0000-4000-8000-000000000002', 'a1650000-0000-4000-8000-00000000000a', 'Geral', 'both'),
  ('c1650000-0000-4000-8000-000000000003', 'a1650000-0000-4000-8000-00000000000a', 'Livre', 'both'),
  ('c1650000-0000-4000-8000-00000000000b', 'b1650000-0000-4000-8000-00000000000b', 'Perfil de B', 'both');

create function pg_temp.role_id(p_name text, p_org uuid default 'a1650000-0000-4000-8000-00000000000a')
returns uuid language sql as $$ select id from public.roles where organization_id = p_org and name = p_name $$;
create function pg_temp.admin_role(p_org uuid default 'a1650000-0000-4000-8000-00000000000a')
returns uuid language sql as $$ select id from public.roles where organization_id = p_org and is_protected $$;
create function pg_temp.audience(p_name text, p_org uuid default 'a1650000-0000-4000-8000-00000000000a')
returns text language sql as $$ select audience from public.roles where organization_id = p_org and name = p_name $$;
create function pg_temp.member(p_org uuid, p_user text, p_type text, p_role uuid, p_status text default 'active')
returns void language sql as $$
  insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
  values (p_org, ('16500000-0000-4000-8000-00000000000' || p_user)::uuid, p_type, p_status, p_role)
$$;
create function pg_temp.membership(p_user text, p_org uuid default 'a1650000-0000-4000-8000-00000000000a')
returns uuid language sql as $$
  select id from public.memberships
   where organization_id = p_org and user_id = ('16500000-0000-4000-8000-00000000000' || p_user)::uuid
$$;
create function pg_temp.save(p_name text, p_audience text)
returns uuid language sql as $$
  select public.save_role('a1650000-0000-4000-8000-00000000000a', pg_temp.role_id(p_name),
                          p_name, null, '[]', p_audience)
$$;
create function pg_temp.act_as(p_user text)
returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '16500000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
-- Mensagem e DETAIL do erro (a contagem de pessoas vai no DETAIL).
create function pg_temp.error_of(p_sql text)
returns text language plpgsql as $$
declare
  v_detail text;
begin
  execute p_sql;
  return null;
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  return sqlerrm || ':' || v_detail;
end;
$$;
grant execute on function pg_temp.role_id(text, uuid), pg_temp.admin_role(uuid),
  pg_temp.audience(text, uuid), pg_temp.membership(text, uuid), pg_temp.save(text, text),
  pg_temp.act_as(text), pg_temp.error_of(text) to authenticated;

-- 1 = admin de A · 2 = admin de B · 3 = profissional de A · 4 = recepção de A (inativa)
select pg_temp.member('a1650000-0000-4000-8000-00000000000a', '1', 'administrative', pg_temp.admin_role());
select pg_temp.member('b1650000-0000-4000-8000-00000000000b', '2', 'administrative',
  pg_temp.admin_role('b1650000-0000-4000-8000-00000000000b'));

-- ===========================================================================
-- Estrutura, semeadura e privilégios
-- ===========================================================================
select col_not_null('public', 'roles', 'audience', 'audience é obrigatório');
select col_default_is('public', 'roles', 'audience', 'both', 'padrão: ambos');
select is(pg_temp.audience('Profissional'), 'health_professional', 'clínica nova: "Profissional" é de saúde');
select is(pg_temp.audience('Administrador(a)'), 'both', 'Administrador(a) é ambos');
select lives_ok($$ select app.seed_default_roles('a1650000-0000-4000-8000-00000000000a') $$,
  'semear de novo continua permitido');
select is(
  (select count(*)::int from public.roles
    where organization_id = 'a1650000-0000-4000-8000-00000000000a' and name = 'Profissional'),
  1, 'e não duplica');
select throws_ok(
  $$ insert into public.roles (organization_id, name, is_protected, audience)
     values ('e1650000-0000-4000-8000-00000000000e', 'Chefe', true, 'administrative') $$,
  '23514', null, 'protegido só pode ser ambos');
select throws_ok(
  $$ insert into public.roles (organization_id, name, audience)
     values ('a1650000-0000-4000-8000-00000000000a', 'Errado', 'todos') $$,
  '23514', null, 'público fora da lista');
select results_eq(
  $$ select a, t, app.role_fits(a, t)
       from unnest(array['administrative','health_professional','both']) a,
            unnest(array['administrative','health_professional']) t
      order by 1, 2 $$,
  $$ values ('administrative'::text, 'administrative'::text, true),
            ('administrative', 'health_professional', false),
            ('both', 'administrative', true),
            ('both', 'health_professional', true),
            ('health_professional', 'administrative', false),
            ('health_professional', 'health_professional', true) $$,
  'role_fits');
select volatility_is('app', 'role_fits', array['text','text'], 'immutable', 'role_fits é immutable');
select hasnt_function('public', 'save_role', array['uuid','uuid','text','text','jsonb'],
  'a assinatura antiga do save_role saiu');
select ok(
  has_function_privilege('authenticated', 'public.save_role(uuid,uuid,text,text,jsonb,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.role_summaries(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.save_role(uuid,uuid,text,text,jsonb,text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.role_summaries(uuid)', 'EXECUTE'),
  'save_role e role_summaries: só authenticated');
select is(
  (select count(*)::int
     from unnest(array['app.role_fits(text,text)', 'app.backfill_role_audience(uuid)',
                       'app.check_membership_role_audience()', 'app.check_role_audience_in_use()',
                       'app.seed_default_roles(uuid)']) f,
          unnest(array['anon', 'authenticated']) r
    where has_function_privilege(r, f, 'EXECUTE')),
  0, 'funções internas: nem anon nem authenticated');

-- ===========================================================================
-- Gatilho do vínculo (vale para todos, inclusive postgres)
-- ===========================================================================
select throws_ok(
  $$ select pg_temp.member('a1650000-0000-4000-8000-00000000000a', '3', 'health_professional',
       pg_temp.role_id('Recepção')) $$,
  'P0L31', 'role_audience_mismatch', 'vínculo de saúde com perfil administrativo');
select lives_ok(
  $$ select pg_temp.member('e1650000-0000-4000-8000-00000000000e', '9', 'health_professional', null) $$,
  'vínculo sem perfil passa');
select throws_ok(
  $$ select pg_temp.member('a1650000-0000-4000-8000-00000000000a', '3', 'health_professional',
       'c1650000-0000-4000-8000-00000000000b') $$,
  '23503', null, 'perfil de outra clínica continua recusado pela chave composta');

set local role authenticated;
select pg_temp.act_as('1');
select throws_ok(
  $$ select public.team_add_invited('a1650000-0000-4000-8000-00000000000a', 'p3@teste165.local',
       pg_temp.role_id('Recepção'), 'health_professional', null, null) $$,
  'P0L31', 'role_audience_mismatch', 'convite de saúde com perfil administrativo');
select lives_ok(
  $$ select public.team_add_invited('a1650000-0000-4000-8000-00000000000a', 'p3@teste165.local',
       pg_temp.role_id('Geral'), 'health_professional', null, null) $$,
  'com perfil "ambos" passa');
select throws_ok(
  $$ select public.team_update_member('a1650000-0000-4000-8000-00000000000a', pg_temp.membership('3'),
       pg_temp.role_id('Recepção'), 'health_professional', null) $$,
  'P0L31', 'role_audience_mismatch', 'trocar para perfil que não serve');
select lives_ok(
  $$ select public.team_update_member('a1650000-0000-4000-8000-00000000000a', pg_temp.membership('3'),
       pg_temp.role_id('Profissional'), 'health_professional', null) $$,
  'trocar para o "Profissional"');
select throws_ok(
  $$ select public.team_update_member('a1650000-0000-4000-8000-00000000000a', pg_temp.membership('3'),
       pg_temp.role_id('Profissional'), 'administrative', null) $$,
  'P0L31', 'role_audience_mismatch', 'mudar o tipo para um que o perfil não serve');
select lives_ok(
  $$ select public.team_update_member('a1650000-0000-4000-8000-00000000000a', pg_temp.membership('1'),
       pg_temp.admin_role(), 'health_professional', null) $$,
  'o protegido serve a qualquer tipo');

-- ===========================================================================
-- save_role e o público
-- ===========================================================================
reset role;
select pg_temp.member('a1650000-0000-4000-8000-00000000000a', '4', 'administrative',
  pg_temp.role_id('Geral'), 'inactive');
select pg_temp.member('a1650000-0000-4000-8000-00000000000a', '5', 'health_professional',
  pg_temp.role_id('Geral'), 'invited');
set local role authenticated;
select pg_temp.act_as('1');

select throws_ok($$ select pg_temp.save('Profissional', 'administrative') $$,
  'P0L32', 'role_audience_in_use', 'perfil usado por profissional de saúde não vira administrativo');
select is(pg_temp.error_of($$ select pg_temp.save('Profissional', 'administrative') $$),
  'role_audience_in_use:1', 'o erro diz quantas pessoas');
select is(pg_temp.error_of($$ select pg_temp.save('Geral', 'health_professional') $$),
  'role_audience_in_use:1', 'inativo também conta');
select is(pg_temp.audience('Profissional'), 'health_professional', 'recusa não muda nada');
select lives_ok($$ select pg_temp.save('Profissional', 'both') $$, 'alargar para ambos sempre pode');
select lives_ok($$ select pg_temp.save('Profissional', 'health_professional') $$,
  'estreitar para o tipo de quem usa pode');
select lives_ok($$ select pg_temp.save('Livre', 'administrative') $$, 'sem uso, grava');
select is(pg_temp.audience('Livre'), 'administrative', 'público gravado');
select lives_ok(
  $$ select public.save_role('a1650000-0000-4000-8000-00000000000a', null, 'Enfermagem', null, '[]',
       'health_professional') $$,
  'perfil novo nasce com o público escolhido');
select is(pg_temp.audience('Enfermagem'), 'health_professional', 'público do perfil novo');
select throws_ok($$ select pg_temp.save('Livre', 'todos') $$, '22023', 'invalid_value', 'público inválido');
select throws_ok($$ select pg_temp.save('Livre', null) $$, '22023', 'invalid_value', 'público vazio');
select throws_ok($$ select pg_temp.save('Administrador(a)', 'administrative') $$,
  'P0L07', 'role_protected', 'o público do protegido não muda');
select throws_ok($$ select pg_temp.save('Administrador(a)', 'both') $$,
  'P0L07', 'protected_role', 'e o protegido continua sem edição');
-- Direto pela API o banco confere igual.
select throws_ok(
  $$ update public.roles set audience = 'administrative' where id = pg_temp.role_id('Profissional') $$,
  'P0L32', 'role_audience_in_use', 'direto: não estreita perfil em uso');
select results_eq(
  $$ select name, audience from public.role_summaries('a1650000-0000-4000-8000-00000000000a')
      where name in ('Administrador(a)', 'Livre', 'Profissional') $$,
  $$ values ('Administrador(a)'::text, 'both'::text), ('Livre', 'administrative'),
            ('Profissional', 'health_professional') $$,
  'role_summaries devolve o público');

-- ===========================================================================
-- Só o Administrador(a) e isolamento A x B
-- ===========================================================================
select pg_temp.act_as('3');
select throws_ok($$ select pg_temp.save('Livre', 'both') $$, '42501', 'forbidden',
  'quem não é administrador não muda o público');
select pg_temp.act_as('2');
select throws_ok($$ select pg_temp.save('Livre', 'both') $$, '42501', 'forbidden',
  'administrador de B não grava em A');
select throws_ok(
  $$ select public.save_role('b1650000-0000-4000-8000-00000000000b', 'c1650000-0000-4000-8000-000000000003',
       'Tomado', null, '[]', 'both') $$,
  '22023', 'role_not_found', 'B não muda perfil de A passando a própria clínica');
reset role;
select results_eq(
  $$ select name, audience from public.roles where id = 'c1650000-0000-4000-8000-000000000003' $$,
  $$ values ('Livre'::text, 'administrative'::text) $$,
  'o perfil de A ficou como estava');
select ok(
  exists (select 1 from app.audit_log
           where organization_id = 'a1650000-0000-4000-8000-00000000000a'
             and entity = 'public.roles' and entity_id = 'c1650000-0000-4000-8000-000000000003'
             and actor_user_id = '16500000-0000-4000-8000-000000000001'
             and 'audience' = any (changed_fields)),
  'a mudança do público fica no registro de atividades');

-- ===========================================================================
-- Retroativo: C tem um administrativo no "Profissional"; D só profissional de saúde
-- ===========================================================================
update public.roles set audience = 'both'
 where organization_id in ('c1650000-0000-4000-8000-00000000000c', 'd1650000-0000-4000-8000-00000000000d')
   and not is_protected;
select pg_temp.member('c1650000-0000-4000-8000-00000000000c', '6', 'administrative',
  pg_temp.role_id('Profissional', 'c1650000-0000-4000-8000-00000000000c'));
select pg_temp.member('d1650000-0000-4000-8000-00000000000d', '7', 'health_professional',
  pg_temp.role_id('Profissional', 'd1650000-0000-4000-8000-00000000000d'));
select app.backfill_role_audience('c1650000-0000-4000-8000-00000000000c');
select is(pg_temp.audience('Profissional', 'c1650000-0000-4000-8000-00000000000c'), 'both',
  'retroativo: usado por administrativo fica ambos');
select is(pg_temp.audience('Profissional', 'd1650000-0000-4000-8000-00000000000d'), 'both',
  'retroativo de C não mexe em D');
select app.backfill_role_audience('d1650000-0000-4000-8000-00000000000d');
select is(pg_temp.audience('Profissional', 'd1650000-0000-4000-8000-00000000000d'), 'health_professional',
  'retroativo: só de saúde vira profissional de saúde');
select is(pg_temp.audience('Administrador(a)', 'd1650000-0000-4000-8000-00000000000d'), 'both',
  'retroativo: protegido fica ambos');

select * from finish();
rollback;
