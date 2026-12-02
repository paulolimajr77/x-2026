-- Correções de segurança da equipe (1.6-fix):
--  1. a resposta do convite não revela se um e-mail tem conta quando a clínica está cheia, e as
--     buscas que não acham ninguém CONTAM no limite por hora;
--  2. aceitar um convite ativa só o vínculo daquela clínica, nunca todos os pendentes.
-- Tudo em begin/rollback; UUIDs fixos deste teste.
begin;
select plan(11);

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a1510000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-151-a', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 1),
  ('b1510000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-151-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 5);
select app.seed_default_roles('a1510000-0000-4000-8000-00000000000a');
select app.seed_default_roles('b1510000-0000-4000-8000-00000000000b');

insert into auth.users (id, email, email_confirmed_at) values
  ('15100000-0000-4000-8000-000000000001', 'admin.a@teste151.local', now()),
  ('15100000-0000-4000-8000-000000000002', 'existe@teste151.local', now()),
  ('15100000-0000-4000-8000-000000000003', 'duas@teste151.local', now()),
  ('15100000-0000-4000-8000-000000000004', 'outra@teste151.local', now());

insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select 'a1510000-0000-4000-8000-00000000000a', '15100000-0000-4000-8000-000000000001', 'administrative', 'active', r.id
  from public.roles r where r.organization_id = 'a1510000-0000-4000-8000-00000000000a' and r.is_protected;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '15100000-0000-4000-8000-000000000001', 'role', 'authenticated', 'aal', 'aal1')::text, true);

-- Clínica cheia: a mesma resposta para e-mail com e sem conta.
select throws_ok(
  $$ select public.team_add_invited('a1510000-0000-4000-8000-00000000000a', 'ninguem@teste151.local',
       (select id from public.roles where organization_id = 'a1510000-0000-4000-8000-00000000000a' and name = 'Profissional'),
       'administrative', null, null) $$,
  'P0L20', 'user_limit_reached', 'clínica cheia + e-mail sem conta = limite de usuários');
select throws_ok(
  $$ select public.team_add_invited('a1510000-0000-4000-8000-00000000000a', 'existe@teste151.local',
       (select id from public.roles where organization_id = 'a1510000-0000-4000-8000-00000000000a' and name = 'Profissional'),
       'administrative', null, null) $$,
  'P0L20', 'user_limit_reached', 'clínica cheia + e-mail com conta = a mesma resposta');

reset role;
update public.organizations set max_users = 5 where id = 'a1510000-0000-4000-8000-00000000000a';
delete from app.email_requests where kind = 'team_add_org';
set local role authenticated;

-- Com vaga: não achar a conta devolve null (sem erro), para a contagem ficar gravada.
select is(
  public.team_add_invited('a1510000-0000-4000-8000-00000000000a', 'ninguem@teste151.local',
    (select id from public.roles where organization_id = 'a1510000-0000-4000-8000-00000000000a' and name = 'Profissional'),
    'administrative', null, null),
  null::uuid, 'e-mail sem conta: devolve null');
select lives_ok(
  $$ select public.team_add_invited('a1510000-0000-4000-8000-00000000000a', 'ninguem' || g || '@teste151.local',
       (select id from public.roles where organization_id = 'a1510000-0000-4000-8000-00000000000a' and name = 'Profissional'),
       'administrative', null, null) from generate_series(1, 29) g $$,
  'mais 29 buscas sem resultado dentro do limite');
select throws_ok(
  $$ select public.team_add_invited('a1510000-0000-4000-8000-00000000000a', 'ninguem31@teste151.local',
       (select id from public.roles where organization_id = 'a1510000-0000-4000-8000-00000000000a' and name = 'Profissional'),
       'administrative', null, null) $$,
  'P0L22', 'rate_limited', 'a 31ª busca na hora = rate_limited (as sem resultado contam)');

-- ---------------------------------------------------------------------------
-- Aceite: uma pessoa convidada por A e por B
-- ---------------------------------------------------------------------------
reset role;
insert into public.memberships (organization_id, user_id, collaborator_type, status) values
  ('a1510000-0000-4000-8000-00000000000a', '15100000-0000-4000-8000-000000000003', 'administrative', 'invited'),
  ('b1510000-0000-4000-8000-00000000000b', '15100000-0000-4000-8000-000000000003', 'administrative', 'invited');

select hasnt_function('public', 'activate_my_invitations', 'não existe mais "ativar todos os convites"');
select ok(
  not has_function_privilege('anon', 'public.activate_my_invitation(uuid)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.activate_my_invitation(uuid)', 'EXECUTE'),
  'activate_my_invitation: só authenticated');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '15100000-0000-4000-8000-000000000004', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is(public.activate_my_invitation('a1510000-0000-4000-8000-00000000000a'), 0,
  'outra pessoa não ativa convite alheio');
select set_config('request.jwt.claims', json_build_object('sub', '15100000-0000-4000-8000-000000000003', 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is(public.activate_my_invitation('a1510000-0000-4000-8000-00000000000a'), 1, 'aceita o convite de A');
reset role;
select is(
  (select status from public.memberships where user_id = '15100000-0000-4000-8000-000000000003'
     and organization_id = 'a1510000-0000-4000-8000-00000000000a'),
  'active', 'o vínculo com A fica ativo');
select is(
  (select status from public.memberships where user_id = '15100000-0000-4000-8000-000000000003'
     and organization_id = 'b1510000-0000-4000-8000-00000000000b'),
  'invited', 'o convite de B continua pendente');

select * from finish();
rollback;
