-- Tarefa 1.32 PR 2: correções da auditoria de segurança de 07/12 no banco.
--  C: public.log_event deixa de ser chamável pela API; paciente tem de ser da clínica.
--  D: o convite não revela se o e-mail tem conta (só o servidor, como service_role, sabe).
--  I: preço do atendimento avulso vem do serviço; mudar só com agenda.price_override e justificativa.
--  J: 1ª parcela paga só com sales.first_paid; equipe sem team_view só vê nome e cor; valores de
--     ajuste da venda só com sales.finance_view.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(14);

-- ---------------------------------------------------------------------------
-- Preparação (como postgres): A = Portugal, B = Brasil
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a3900000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-390-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 20),
  ('b3900000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-390-b', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 20);

select app.seed_default_roles(id) from public.organizations where slug like 'teste-390-%';

insert into auth.users (id, email, email_confirmed_at)
select ('39000000-0000-4000-8000-00000000000' || n)::uuid, 'u' || n || '@teste390.local', now()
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

insert into public.patients (id, organization_id, full_name) values
  ('f3900000-0000-4000-8000-0000000000a1', 'a3900000-0000-4000-8000-00000000000a', 'Paciente A'),
  ('f3900000-0000-4000-8000-0000000000b1', 'b3900000-0000-4000-8000-00000000000b', 'Paciente B');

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

select * from finish();
rollback;
