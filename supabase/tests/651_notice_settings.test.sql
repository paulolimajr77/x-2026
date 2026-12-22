-- Tarefa 2.4n (Onda 2), PR B: opções de aviso da clínica. Cobre save_notice_settings e
-- set_notice_sound (permissão clinic_settings.hours_edit, isolamento entre duas clínicas, valores
-- inválidos, caminho do som só da própria clínica, registro de atividades), as opções dentro de
-- conversation_notice_facts (sem o caminho do arquivo) e o bucket privado org-sounds.
-- Tudo dentro de begin/rollback; UUIDs fixos deste teste.
begin;
select plan(30);

insert into public.organizations (id, name, slug, country, currency, locale, timezone) values
  ('a6510000-0000-4000-8000-00000000000a', 'Opção A', 'teste-651-a', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon'),
  ('b6510000-0000-4000-8000-00000000000b', 'Opção B', 'teste-651-b', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon');
update public.organizations set max_users = 20 where slug like 'teste-651-%';
select app.seed_default_roles(id) from public.organizations where slug like 'teste-651-%';
-- 01 administrador de A · 02 só vê conversas em A · 03 administrador de B
insert into auth.users (id, email)
select ('65100000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste651.local'
  from unnest(array['01','02','03']) as n;
insert into public.roles (id, organization_id, name) values
  ('c6510000-0000-4000-8000-000000000002', 'a6510000-0000-4000-8000-00000000000a', 'Conversas');
insert into public.role_permissions (role_id, organization_id, permission_key) values
  ('c6510000-0000-4000-8000-000000000002', 'a6510000-0000-4000-8000-00000000000a', 'ai_channels.conversations_view');
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select 'a6510000-0000-4000-8000-00000000000a', '65100000-0000-4000-8000-000000000001',
       'administrative', 'active', r.id
  from public.roles r where r.organization_id = 'a6510000-0000-4000-8000-00000000000a' and r.is_protected;
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select 'b6510000-0000-4000-8000-00000000000b', '65100000-0000-4000-8000-000000000003',
       'administrative', 'active', r.id
  from public.roles r where r.organization_id = 'b6510000-0000-4000-8000-00000000000b' and r.is_protected;
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id) values
  ('a6510000-0000-4000-8000-00000000000a', '65100000-0000-4000-8000-000000000002', 'administrative', 'active', 'c6510000-0000-4000-8000-000000000002');

insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash) values
  ('d6510000-0000-4000-8000-00000000000a', 'a6510000-0000-4000-8000-00000000000a', 'whatsapp_waha', 'Recepção', 'connected', repeat('a', 64)),
  ('d6510000-0000-4000-8000-00000000000b', 'b6510000-0000-4000-8000-00000000000b', 'whatsapp_waha', 'Outra', 'connected', repeat('b', 64));
insert into public.contacts (id, organization_id, address_kind, address, display_name) values
  ('e6510000-0000-4000-8000-000000000001', 'a6510000-0000-4000-8000-00000000000a', 'phone', '+351910000001', 'Contato A'),
  ('e6510000-0000-4000-8000-000000000002', 'b6510000-0000-4000-8000-00000000000b', 'phone', '+351910000002', 'Contato B');
insert into public.conversations (id, organization_id, channel_id, contact_id, status, unread_count) values
  ('f6510000-0000-4000-8000-00000000000a', 'a6510000-0000-4000-8000-00000000000a', 'd6510000-0000-4000-8000-00000000000a', 'e6510000-0000-4000-8000-000000000001', 'open', 1),
  ('f6510000-0000-4000-8000-00000000000b', 'b6510000-0000-4000-8000-00000000000b', 'd6510000-0000-4000-8000-00000000000b', 'e6510000-0000-4000-8000-000000000002', 'open', 1);

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '65100000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true) $$;
create function pg_temp.a() returns uuid language sql immutable as $$ select 'a6510000-0000-4000-8000-00000000000a'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$ select 'b6510000-0000-4000-8000-00000000000b'::uuid $$;
create function pg_temp.facts(p_org uuid, p_conv text) returns jsonb language sql as $$
  select public.conversation_notice_facts(p_org, ('f6510000-0000-4000-8000-00000000000' || p_conv)::uuid) $$;
grant execute on function pg_temp.act_as(text), pg_temp.a(), pg_temp.b(), pg_temp.facts(uuid, text)
  to authenticated, anon;

-- Funções e permissão de execução
select ok(not has_function_privilege('anon', 'public.save_notice_settings(uuid, text, boolean)', 'execute')
          and not has_function_privilege('anon', 'public.set_notice_sound(uuid, text)', 'execute'),
          'anon não executa save_notice_settings nem set_notice_sound');
select ok(has_function_privilege('authenticated', 'public.save_notice_settings(uuid, text, boolean)', 'execute')
          and has_function_privilege('authenticated', 'public.set_notice_sound(uuid, text)', 'execute'),
          'authenticated executa as duas');

-- Sem linha em org_settings: o padrão de fábrica chega nos fatos do aviso.
set local role authenticated;
select pg_temp.act_as('02');
select is(pg_temp.facts(pg_temp.a(), 'a') -> 'options',
          '{"lockScreen": "hidden", "channelColor": true, "soundId": null}'::jsonb,
          'sem linha gravada: o aviso não mostra nada fora do app, cor ligada, som do produto');

-- Permissão: ver conversas não basta para mudar as opções.
select throws_ok($$ select public.save_notice_settings(pg_temp.a(), 'name', false) $$, '42501', 'forbidden',
  'quem só vê conversas não grava as opções');
select throws_ok($$ select public.set_notice_sound(pg_temp.a(), null) $$, '42501', 'forbidden',
  'quem só vê conversas não troca o som');

-- Isolamento: o administrador de B não grava em A (nem troca o som de A).
select pg_temp.act_as('03');
select throws_ok($$ select public.save_notice_settings(pg_temp.a(), 'name', false) $$, '42501', 'forbidden',
  'administrador de outra clínica não grava as opções de A');
select throws_ok($$ select public.set_notice_sound(pg_temp.a(), null) $$, '42501', 'forbidden',
  'administrador de outra clínica não troca o som de A');

-- O administrador de A grava.
select pg_temp.act_as('01');
select lives_ok($$ select public.save_notice_settings(pg_temp.a(), 'name', false) $$,
  'o administrador grava o que aparece fora do app e a cor do canal');
select throws_ok($$ select public.save_notice_settings(pg_temp.a(), 'tudo', true) $$, '22023', 'invalid_notice_settings',
  'modo desconhecido é recusado');
select throws_ok($$ select public.save_notice_settings(pg_temp.a(), 'name', null) $$, '22023', 'invalid_notice_settings',
  'cor nula é recusada');
select throws_ok($$ select public.save_notice_settings(pg_temp.a(), null, true) $$, '22023', 'invalid_notice_settings',
  'modo nulo é recusado');
select is((select s.notice_lock_screen || ':' || s.notice_channel_color::text
             from public.org_settings s where s.organization_id = pg_temp.a()),
          'name:false', 'o que foi gravado está lá, e a recusa não mudou nada');
select is((select count(*)::int from public.org_settings s where s.organization_id = pg_temp.b()), 0,
  'A gravação de A não criou linha em B');

-- O caminho do som é da própria clínica, no formato <clínica>/<uuid>.<ext>.
select throws_ok($$ select public.set_notice_sound(pg_temp.a(),
    'b6510000-0000-4000-8000-00000000000b/11111111-1111-4111-8111-111111111111.mp3') $$,
  '22023', 'invalid_sound_path', 'caminho de outra clínica é recusado');
select throws_ok($$ select public.set_notice_sound(pg_temp.a(),
    'a6510000-0000-4000-8000-00000000000a/11111111-1111-4111-8111-111111111111.exe') $$,
  '22023', 'invalid_sound_path', 'extensão fora de MP3, OGG e WAV é recusada');
select throws_ok($$ select public.set_notice_sound(pg_temp.a(),
    'a6510000-0000-4000-8000-00000000000a/../b6510000-0000-4000-8000-00000000000b/x.mp3') $$,
  '22023', 'invalid_sound_path', 'nome de arquivo de fora nunca vira caminho');
select is(public.set_notice_sound(pg_temp.a(),
    'a6510000-0000-4000-8000-00000000000a/11111111-1111-4111-8111-111111111111.mp3'), null,
  'primeiro som: não havia caminho antigo');
select is(public.set_notice_sound(pg_temp.a(),
    'a6510000-0000-4000-8000-00000000000a/22222222-2222-4222-8222-222222222222.ogg'),
  'a6510000-0000-4000-8000-00000000000a/11111111-1111-4111-8111-111111111111.mp3',
  'trocar devolve o caminho que valia, para a rota apagar o arquivo antigo');

-- Os fatos levam as opções de A (a pessoa que só vê conversas lê), sem o caminho.
select pg_temp.act_as('02');
select is(pg_temp.facts(pg_temp.a(), 'a') -> 'options',
          '{"lockScreen": "name", "channelColor": false, "soundId": "22222222-2222-4222-8222-222222222222"}'::jsonb,
          'o aviso recebe as opções da clínica');
select ok(position('a6510000-0000-4000-8000-00000000000a/' in pg_temp.facts(pg_temp.a(), 'a')::text) = 0,
  'o caminho do arquivo no Storage não sai do banco');
select pg_temp.act_as('03');
select is(pg_temp.facts(pg_temp.b(), 'b') -> 'options',
          '{"lockScreen": "hidden", "channelColor": true, "soundId": null}'::jsonb,
          'B continua com o padrão: as opções de A não vazam');
select is(pg_temp.facts(pg_temp.b(), 'a'), null, 'conversa de A pedida como se fosse de B = nulo');
select throws_ok($$ select pg_temp.facts(pg_temp.a(), 'a') $$, '42501', 'forbidden',
  'administrador de B não lê os fatos de A');

-- Voltar ao som do produto.
select pg_temp.act_as('01');
select is(public.set_notice_sound(pg_temp.a(), null),
  'a6510000-0000-4000-8000-00000000000a/22222222-2222-4222-8222-222222222222.ogg',
  'voltar ao som do produto devolve o caminho a apagar');
select is((select s.notice_sound_path from public.org_settings s where s.organization_id = pg_temp.a()), null,
  'o caminho ficou nulo');

-- Escrita direta da tabela é barrada: só as funções gravam.
select throws_ok($$ update public.org_settings set notice_lock_screen = 'name_and_text'
                      where organization_id = pg_temp.a() $$, '42501', null,
  'a sessão não grava org_settings direto');

-- O registro de atividades guarda cada gravação, com quem mudou.
reset role;
select cmp_ok((select count(*)::int from app.audit_log l
                where l.organization_id = 'a6510000-0000-4000-8000-00000000000a'
                  and l.entity = 'public.org_settings'
                  and l.actor_user_id = '65100000-0000-4000-8000-000000000001'),
  '>=', 3, 'as gravações das opções e do som ficam no registro de atividades');

-- O CHECK da coluna vale também para quem ignora a função (defesa em profundidade).
select throws_ok($$ update public.org_settings set notice_sound_path =
    'b6510000-0000-4000-8000-00000000000b/11111111-1111-4111-8111-111111111111.mp3'
    where organization_id = 'a6510000-0000-4000-8000-00000000000a' $$, '23514', null,
  'a própria coluna recusa caminho de outra clínica');

-- Bucket privado do som (1 MB; MP3, OGG, WAV).
select ok(case when to_regclass('storage.buckets') is null then true
               else exists (select 1 from storage.buckets b where b.id = 'org-sounds' and not b.public
                              and b.file_size_limit = 1048576
                              and b.allowed_mime_types @> array['audio/mpeg', 'audio/ogg', 'audio/wav']
                              and cardinality(b.allowed_mime_types) = 3) end,
  'o bucket org-sounds é privado, de 1 MB, só áudio');
select ok(case when to_regclass('storage.objects') is null then true
               else not exists (select 1 from pg_policies p
                                 where p.schemaname = 'storage' and p.tablename = 'objects'
                                   and (coalesce(p.qual, '') || coalesce(p.with_check, '')) like '%org-sounds%') end,
  'nenhuma política do Storage abre o org-sounds à sessão: só o app, com a chave de serviço');

select * from finish();
rollback;
