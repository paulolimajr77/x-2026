-- Tarefa 2.5 (Onda 2): identificação do paciente pelo número.
-- contact_patient_links, app.contact_candidates, conversation_candidates, set_conversation_subject,
-- link/unlink_contact_patient, permissão ai_channels.conversations_reply e o nono dígito do BR.
-- Cobre: titular/dependentes/ligação manual, arquivado/inativo fora, telefone de emergência fora,
-- "só os meus", sem patients.view, isolamento entre duas clínicas. Tudo em begin/rollback.
begin;
select plan(55);

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a5700000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-570-a', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30),
  ('b5700000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-570-b', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-570-%';

insert into auth.users (id, email)
select ('57000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste570.local'
  from unnest(array['01','02','03','04','05','06','07','08']) as n;

-- 01 Recepção A (conversas + responder + patients.view team + edit) · 02 "Só os meus" A
-- (conversas + responder + patients.view own + edit) · 03 Sem pacientes A (conversas + responder)
-- · 04 Administrador(a) A · 05 Recepção B · 06 Só leitura A (conversas + patients.view)
-- · 07 Edita pacientes mas não responde A (conversas + patients.view + edit)
-- · 08 Sem conversas A (patients.view + edit).
-- 06 também serve para "responde sem editar" depois de ganhar conversations_reply (abaixo).
insert into public.roles (id, organization_id, name) values
  ('c5700000-0000-4000-8000-000000000001', 'a5700000-0000-4000-8000-00000000000a', 'Recepção'),
  ('c5700000-0000-4000-8000-000000000002', 'a5700000-0000-4000-8000-00000000000a', 'Próprios'),
  ('c5700000-0000-4000-8000-000000000003', 'a5700000-0000-4000-8000-00000000000a', 'Sem pacientes'),
  ('c5700000-0000-4000-8000-000000000005', 'b5700000-0000-4000-8000-00000000000b', 'Recepção'),
  ('c5700000-0000-4000-8000-000000000006', 'a5700000-0000-4000-8000-00000000000a', 'Leitura'),
  ('c5700000-0000-4000-8000-000000000007', 'a5700000-0000-4000-8000-00000000000a', 'Sem resposta'),
  ('c5700000-0000-4000-8000-000000000008', 'a5700000-0000-4000-8000-00000000000a', 'Sem conversas');
insert into public.role_permissions (role_id, organization_id, permission_key, scope)
select r, o::uuid, k, s from (values
  ('01', 'ai_channels.conversations_view', null), ('01', 'ai_channels.conversations_reply', null),
  ('01', 'patients.view', 'team'), ('01', 'patients.edit', null),
  ('02', 'ai_channels.conversations_view', null), ('02', 'ai_channels.conversations_reply', null),
  ('02', 'patients.view', 'own'), ('02', 'patients.edit', null),
  ('03', 'ai_channels.conversations_view', null), ('03', 'ai_channels.conversations_reply', null),
  ('06', 'ai_channels.conversations_view', null), ('06', 'patients.view', 'team'),
  ('07', 'ai_channels.conversations_view', null), ('07', 'patients.view', 'team'),
  ('07', 'patients.edit', null),
  ('08', 'patients.view', 'team'), ('08', 'patients.edit', null)
) v(n, k, s)
cross join lateral (select ('c5700000-0000-4000-8000-0000000000' || n)::uuid as r,
  'a5700000-0000-4000-8000-00000000000a' as o) x;
insert into public.role_permissions (role_id, organization_id, permission_key, scope)
select 'c5700000-0000-4000-8000-000000000005'::uuid, 'b5700000-0000-4000-8000-00000000000b'::uuid, k, s
  from (values ('ai_channels.conversations_view', null), ('ai_channels.conversations_reply', null),
               ('patients.view', 'team'), ('patients.edit', null)) v(k, s);

insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select o::uuid, ('57000000-0000-4000-8000-0000000000' || u)::uuid, 'administrative', 'active',
       coalesce(('c5700000-0000-4000-8000-0000000000' || role)::uuid,
                (select id from public.roles where organization_id = o::uuid and is_protected))
  from (values
    ('01', 'a5700000-0000-4000-8000-00000000000a', '01'),
    ('02', 'a5700000-0000-4000-8000-00000000000a', '02'),
    ('03', 'a5700000-0000-4000-8000-00000000000a', '03'),
    ('04', 'a5700000-0000-4000-8000-00000000000a', null),
    ('05', 'b5700000-0000-4000-8000-00000000000b', '05'),
    ('06', 'a5700000-0000-4000-8000-00000000000a', '06'),
    ('07', 'a5700000-0000-4000-8000-00000000000a', '07'),
    ('08', 'a5700000-0000-4000-8000-00000000000a', '08')) v(u, o, role);

-- Pacientes. e1 titular (ficha SEM o nono dígito), e2/e3 dependentes, e4 dependente arquivado,
-- e5 mesmo telefone mas inativo, e6 só emergência igual, e7 sem telefone (ligação manual),
-- e8 titular "só meu" do usuário 02 (criado por ele), f1 paciente de B com o mesmo telefone.
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a5700000-0000-4000-8000-00000000000a'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b5700000-0000-4000-8000-00000000000b'::uuid $$;
create function pg_temp.p(n text) returns uuid language sql immutable as $$
  select ('e5700000-0000-4000-8000-0000000000' || n)::uuid $$;

insert into public.patients (id, organization_id, full_name, preferred_name, phone_e164, status)
values
  (pg_temp.p('e1'), pg_temp.a(), 'Maria Silva', null, '+553198966398', 'active'),
  (pg_temp.p('e5'), pg_temp.a(), 'Inês Inativa', null, '+5531998966398', 'inactive'),
  (pg_temp.p('e7'), pg_temp.a(), 'Lia Manual', 'Lili', null, 'active'),
  (pg_temp.p('f1'), pg_temp.b(), 'Outra Clínica', null, '+5531998966398', 'active');
insert into public.patients (id, organization_id, full_name, responsible_patient_id,
  responsible_relationship, archived_at)
values
  (pg_temp.p('e2'), pg_temp.a(), 'Pedro Silva', pg_temp.p('e1'), 'parent', null),
  (pg_temp.p('e3'), pg_temp.a(), 'Ana Silva', pg_temp.p('e1'), 'parent', null),
  (pg_temp.p('e4'), pg_temp.a(), 'Rui Arquivado', pg_temp.p('e1'), 'parent', now());
insert into public.patients (id, organization_id, full_name, emergency_phone_e164) values
  (pg_temp.p('e6'), pg_temp.a(), 'Emergência Igual', '+5531998966398');
insert into public.patients (id, organization_id, full_name, billing_phone_e164) values
  (pg_temp.p('e9'), pg_temp.a(), 'Cobrança Igual', '+5531998966398');
-- created_by vem do JWT no insert: o paciente "do usuário 02".
select set_config('request.jwt.claims',
  '{"sub":"57000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
insert into public.patients (id, organization_id, full_name, phone_e164) values
  (pg_temp.p('e8'), pg_temp.a(), 'Nuno Meu', '+5531997000000');
select set_config('request.jwt.claims', '', true);

insert into public.channels (id, organization_id, kind, name, webhook_token_hash) values
  ('d5700000-0000-4000-8000-00000000000a', pg_temp.a(), 'whatsapp_waha', 'A', repeat('a', 64)),
  ('d5700000-0000-4000-8000-00000000000b', pg_temp.b(), 'whatsapp_waha', 'B', repeat('b', 64));
insert into public.contacts (id, organization_id, address_kind, address) values
  ('f5700000-0000-4000-8000-00000000000a', pg_temp.a(), 'phone', '+5531998966398'),
  ('f5700000-0000-4000-8000-00000000000c', pg_temp.a(), 'telegram', '123'),
  ('f5700000-0000-4000-8000-00000000000e', pg_temp.a(), 'web_visitor', '+5531998966398'),
  ('f5700000-0000-4000-8000-00000000000d', pg_temp.a(), 'phone', '+5531997000000'),
  ('f5700000-0000-4000-8000-00000000000b', pg_temp.b(), 'phone', '+351910000001');
insert into public.conversations (id, organization_id, channel_id, contact_id) values
  ('15700000-0000-4000-8000-00000000000a', pg_temp.a(), 'd5700000-0000-4000-8000-00000000000a',
   'f5700000-0000-4000-8000-00000000000a'),
  ('15700000-0000-4000-8000-00000000000c', pg_temp.a(), 'd5700000-0000-4000-8000-00000000000a',
   'f5700000-0000-4000-8000-00000000000c'),
  ('15700000-0000-4000-8000-00000000000d', pg_temp.a(), 'd5700000-0000-4000-8000-00000000000a',
   'f5700000-0000-4000-8000-00000000000d'),
  ('15700000-0000-4000-8000-00000000000b', pg_temp.b(), 'd5700000-0000-4000-8000-00000000000b',
   'f5700000-0000-4000-8000-00000000000b');

create function pg_temp.act_as(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '57000000-0000-4000-8000-0000000000' || u, 'role', 'authenticated')::text, true) $$;
create function pg_temp.code(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate || ':' || sqlerrm;
end;
$$;
-- "relacao:nome" na ordem devolvida, mais o total oculto.
create function pg_temp.cand(p_org uuid, p_conv uuid) returns text language plpgsql as $$
declare
  j jsonb;
begin
  j := public.conversation_candidates(p_org, p_conv);
  return coalesce((select string_agg((c ->> 'relation') || ':' || (c ->> 'first_name'), ','
                                     order by n)
                     from jsonb_array_elements(j -> 'candidates') with ordinality t(c, n)), '')
         || '|' || (j ->> 'hidden_count');
exception when others then
  return sqlstate || ':' || sqlerrm;
end;
$$;
grant execute on function pg_temp.a(), pg_temp.b(), pg_temp.p(text), pg_temp.act_as(text),
  pg_temp.code(text), pg_temp.cand(uuid, uuid) to authenticated, service_role;

-- Nono dígito: mesmos casos do tests/unit/channel-address.test.ts.
select is(app.phone_variants('+5531932345678'), array['+5531932345678'],
  '9 grudado em fixo: só a própria grafia');
select is(app.phone_variants('+553198966398'), array['+5531998966398', '+553198966398'],
  'celular sem o 9: canônica primeiro');
select is(app.phone_variants('+5531998966398'), array['+5531998966398', '+553198966398'],
  'celular com o 9: as duas');
select is(app.phone_variants('+553132345678'), array['+553132345678'], 'fixo BR: uma');
select is(app.phone_variants('+351910000001'), array['+351910000001'], 'Portugal: uma');

select is((select array_to_string(depends_on, ',') from public.permission_catalog
  where key = 'ai_channels.conversations_reply'), 'ai_channels.conversations_view',
  'permissão de responder depende de ver as conversas');

-- Fonte única: app.contact_candidates (como dono).
select results_eq(
  $$ select relation, first_name from app.contact_candidates(pg_temp.a(),
       'f5700000-0000-4000-8000-00000000000a') $$,
  $$ values ('self', 'Maria'), ('dependent', 'Ana'), ('dependent', 'Pedro') $$,
  'titular (ficha sem o 9) e 2 dependentes; arquivado, inativo, emergência, cobrança e outra clínica fora');
select is_empty(
  $$ select 1 from app.contact_candidates(pg_temp.b(), 'f5700000-0000-4000-8000-00000000000a') $$,
  'contato de A pedido como B: nada');

select is_empty(
  $$ select 1 from app.contact_candidates(pg_temp.a(), 'f5700000-0000-4000-8000-00000000000e') $$,
  'endereço que não é telefone não identifica ninguém, mesmo com um número escrito');

-- Tela: conversation_candidates.
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.cand(pg_temp.a(), '15700000-0000-4000-8000-00000000000a'),
  'self:Maria,dependent:Ana,dependent:Pedro|0', 'recepção vê os três');
select pg_temp.act_as('04');
select is(pg_temp.cand(pg_temp.a(), '15700000-0000-4000-8000-00000000000a'),
  'self:Maria,dependent:Ana,dependent:Pedro|0', 'administrador tem tudo, sem linha de permissão');
select pg_temp.act_as('02');
select is(pg_temp.cand(pg_temp.a(), '15700000-0000-4000-8000-00000000000a'), '|3',
  '"só os meus": paciente alheio só na contagem, sem nome');
select is(pg_temp.cand(pg_temp.a(), '15700000-0000-4000-8000-00000000000d'), 'self:Nuno|0',
  '"só os meus": vê o nome do próprio paciente');
select pg_temp.act_as('03');
select is(pg_temp.cand(pg_temp.a(), '15700000-0000-4000-8000-00000000000a'), '|3',
  'sem patients.view: só a contagem');
select pg_temp.act_as('05');
select is(pg_temp.cand(pg_temp.a(), '15700000-0000-4000-8000-00000000000a'), '42501:forbidden',
  'B não lê candidatos de A');
select is(pg_temp.cand(pg_temp.b(), '15700000-0000-4000-8000-00000000000a'),
  '22023:conversation_not_found', 'conversa de A pedida como B: não existe');

-- Assunto da conversa.
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.set_conversation_subject(pg_temp.a(),
  '15700000-0000-4000-8000-00000000000a', pg_temp.p('e2')) $$), 'ok', 'escolhe o dependente');
select is((select subject_patient_id from public.conversations
  where id = '15700000-0000-4000-8000-00000000000a'), pg_temp.p('e2'), 'gravou');
select is(pg_temp.code($$ select public.set_conversation_subject(pg_temp.a(),
  '15700000-0000-4000-8000-00000000000a', pg_temp.p('e6')) $$), 'P0001:subject_not_candidate',
  'paciente fora da lista');
select is(pg_temp.code($$ select public.set_conversation_subject(pg_temp.a(),
  '15700000-0000-4000-8000-00000000000a', pg_temp.p('f1')) $$), 'P0001:subject_not_candidate',
  'paciente de B não é candidato');
select is(pg_temp.code($$ select public.set_conversation_subject(pg_temp.a(),
  '15700000-0000-4000-8000-00000000000a', null) $$), 'ok', 'nulo limpa');
select pg_temp.act_as('02');
select is(pg_temp.code($$ select public.set_conversation_subject(pg_temp.a(),
  '15700000-0000-4000-8000-00000000000a', pg_temp.p('e1')) $$), 'P0001:subject_not_candidate',
  '"só os meus" não escolhe paciente alheio');
select pg_temp.act_as('06');
select is(pg_temp.code($$ select public.set_conversation_subject(pg_temp.a(),
  '15700000-0000-4000-8000-00000000000a', pg_temp.p('e1')) $$), '42501:forbidden',
  'sem conversations_reply');
select pg_temp.act_as('05');
select is(pg_temp.code($$ select public.set_conversation_subject(pg_temp.a(),
  '15700000-0000-4000-8000-00000000000a', pg_temp.p('e1')) $$), '42501:forbidden', 'B em A');

select pg_temp.act_as('04');
select is(pg_temp.code($$ select public.set_conversation_subject(pg_temp.a(),
  '15700000-0000-4000-8000-00000000000a', pg_temp.p('e1')) $$), 'ok',
  'administrador responde sem linha de permissão');

select pg_temp.act_as('05');
select is(pg_temp.code($$ select public.set_conversation_subject(pg_temp.b(),
  '15700000-0000-4000-8000-00000000000a', null) $$), '22023:conversation_not_found',
  'conversa de A não se altera como B');

-- Ligação manual (canal sem telefone).
select pg_temp.act_as('01');
select is(pg_temp.cand(pg_temp.a(), '15700000-0000-4000-8000-00000000000c'), '|0',
  'Telegram sem ligação: ninguém');
select is(pg_temp.code($$ select public.link_contact_patient(pg_temp.a(),
  'f5700000-0000-4000-8000-00000000000c', pg_temp.p('e7')) $$), 'ok', 'liga');
select is(pg_temp.code($$ select public.link_contact_patient(pg_temp.a(),
  'f5700000-0000-4000-8000-00000000000c', pg_temp.p('e7')) $$), 'ok', 'ligar de novo não duplica');
select is(pg_temp.cand(pg_temp.a(), '15700000-0000-4000-8000-00000000000c'), 'linked:Lili|0',
  'ligação manual vira candidato, com o nome preferido');
select is(pg_temp.code($$ select public.link_contact_patient(pg_temp.a(),
  'f5700000-0000-4000-8000-00000000000c', pg_temp.p('f1')) $$), '23503:patient_not_found',
  'contato de A a paciente de B');
select is(pg_temp.code($$ select public.link_contact_patient(pg_temp.a(),
  'f5700000-0000-4000-8000-00000000000b', pg_temp.p('e7')) $$), '23503:contact_not_found',
  'contato de B em A');
select is(pg_temp.code($$ select public.link_contact_patient(pg_temp.a(),
  'f5700000-0000-4000-8000-00000000000c', pg_temp.p('e4')) $$), '23503:patient_not_found',
  'paciente arquivado não se liga');
select pg_temp.act_as('02');
select is(pg_temp.code($$ select public.link_contact_patient(pg_temp.a(),
  'f5700000-0000-4000-8000-00000000000c', pg_temp.p('e1')) $$), '23503:patient_not_found',
  '"só os meus" não liga paciente alheio');
select is((select count(*)::int from public.contact_patient_links), 0,
  '"só os meus": não vê ligação de paciente alheio');
select is(pg_temp.code($$ select public.unlink_contact_patient(pg_temp.a(),
  'f5700000-0000-4000-8000-00000000000c', pg_temp.p('e7')) $$), '23503:patient_not_found',
  '"só os meus" não desliga paciente alheio');
select pg_temp.act_as('03');
select is(pg_temp.code($$ select public.link_contact_patient(pg_temp.a(),
  'f5700000-0000-4000-8000-00000000000c', pg_temp.p('e7')) $$), '42501:forbidden',
  'sem patients.edit');
select is((select count(*)::int from public.contact_patient_links), 0,
  'sem patients.view não lê ligações');
select pg_temp.act_as('05');
select is((select count(*)::int from public.contact_patient_links), 0, 'B não lê ligação de A');
select is(pg_temp.code($$ insert into public.contact_patient_links
  (organization_id, contact_id, patient_id) values (pg_temp.b(),
  'f5700000-0000-4000-8000-00000000000b', pg_temp.p('f1')) $$),
  '42501:permission denied for table contact_patient_links', 'ninguém grava direto');

-- A ligação existe: quem pode ler lê; quem não pode responder não liga nem desliga.
select pg_temp.act_as('01');
select is((select count(*)::int from public.contact_patient_links), 1, 'recepção lê a ligação');
select public.link_contact_patient(pg_temp.a(), 'f5700000-0000-4000-8000-00000000000c',
  pg_temp.p('e8'));
select pg_temp.act_as('02');
select is((select patient_id from public.contact_patient_links), pg_temp.p('e8'),
  '"só os meus" lê só a ligação do próprio paciente');
select pg_temp.act_as('07');
select is(pg_temp.code($$ select public.link_contact_patient(pg_temp.a(),
  'f5700000-0000-4000-8000-00000000000c', pg_temp.p('e1')) $$), '42501:forbidden',
  'ligar sem conversations_reply');
select is(pg_temp.code($$ select public.unlink_contact_patient(pg_temp.a(),
  'f5700000-0000-4000-8000-00000000000c', pg_temp.p('e7')) $$), '42501:forbidden',
  'desligar sem conversations_reply');
select pg_temp.act_as('03');
select is(pg_temp.code($$ select public.unlink_contact_patient(pg_temp.a(),
  'f5700000-0000-4000-8000-00000000000c', pg_temp.p('e7')) $$), '42501:forbidden',
  'desligar sem patients.edit');
select pg_temp.act_as('05');
select is(pg_temp.code($$ select public.link_contact_patient(pg_temp.a(),
  'f5700000-0000-4000-8000-00000000000c', pg_temp.p('e1')) $$), '42501:forbidden', 'B liga em A');
select is(pg_temp.code($$ select public.unlink_contact_patient(pg_temp.a(),
  'f5700000-0000-4000-8000-00000000000c', pg_temp.p('e7')) $$), '42501:forbidden',
  'B desliga em A');

-- Sem conversations_view: nem candidatos, nem ligações.
select pg_temp.act_as('08');
select is(pg_temp.cand(pg_temp.a(), '15700000-0000-4000-8000-00000000000a'), '42501:forbidden',
  'sem conversations_view não lê candidatos');
select is((select count(*)::int from public.contact_patient_links), 0,
  'sem conversations_view não lê ligações');
-- Responde mas não edita paciente: ver não basta para ligar ou desligar.
reset role;
insert into public.role_permissions (role_id, organization_id, permission_key)
values ('c5700000-0000-4000-8000-000000000006', pg_temp.a(), 'ai_channels.conversations_reply');
set local role authenticated;
select pg_temp.act_as('06');
select is(pg_temp.code($$ select public.link_contact_patient(pg_temp.a(),
  'f5700000-0000-4000-8000-00000000000c', pg_temp.p('e1')) $$), '42501:forbidden',
  'ligar só com patients.view');
select is(pg_temp.code($$ select public.unlink_contact_patient(pg_temp.a(),
  'f5700000-0000-4000-8000-00000000000c', pg_temp.p('e7')) $$), '42501:forbidden',
  'desligar só com patients.view');
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.link_contact_patient(pg_temp.a(),
  'f5700000-0000-4000-8000-00000000000c', pg_temp.p('e5')) $$), '23503:patient_not_found',
  'paciente inativo não se liga');

-- Desligar limpa o assunto que deixou de ser candidato.
select pg_temp.act_as('01');
select public.set_conversation_subject(pg_temp.a(), '15700000-0000-4000-8000-00000000000c',
  pg_temp.p('e7'));
select is(pg_temp.code($$ select public.unlink_contact_patient(pg_temp.a(),
  'f5700000-0000-4000-8000-00000000000c', pg_temp.p('e7')) $$), 'ok', 'desliga');
select is((select subject_patient_id from public.conversations
  where id = '15700000-0000-4000-8000-00000000000c'), null::uuid, 'assunto limpo');

-- Ligação e funções internas fora do alcance da sessão.
select ok(not has_function_privilege('authenticated',
  'app.contact_candidates(uuid, uuid)', 'execute'), 'authenticated não executa a fonte');

reset role;
select * from finish();
rollback;
