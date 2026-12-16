-- Tarefa 2.2c (Onda 2): religar um número de WhatsApp desligado (reenable_whatsapp_waha).
-- Cobre: isolamento entre duas clínicas, permissão, limite, vaga WAHA, privilégios e o que o canal
-- mantém. Tudo em begin/rollback (a503…/b503…).
begin;
select plan(30);

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users, status) values
  ('a5030000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-503-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30, 'active'),
  ('b5030000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-503-b', 'BR', 'BRL', 'pt-BR',
   'America/Sao_Paulo', 30, 'active');
select app.seed_default_roles(id) from public.organizations where slug like 'teste-503-%';

-- 01 admin A · 02 channels_connect A · 03 whatsapp_connect A · 04 conversations_view A (lê o
-- canal, não religa) · 05 admin B · 06 channels_disconnect A (lê, desliga, não religa).
insert into auth.users (id, email)
select ('50300000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste503.local'
  from unnest(array['01','02','03','04','05','06']) as n;
insert into public.roles (id, organization_id, name)
select v.id::uuid, 'a5030000-0000-4000-8000-00000000000a', v.name from (values
  ('e5030000-0000-4000-8000-000000000002', 'Liga canal'),
  ('e5030000-0000-4000-8000-000000000003', 'Liga WhatsApp'),
  ('e5030000-0000-4000-8000-000000000004', 'Vê conversas'),
  ('e5030000-0000-4000-8000-000000000006', 'Desliga canal')) as v(id, name);
insert into public.role_permissions (role_id, organization_id, permission_key)
select v.id::uuid, 'a5030000-0000-4000-8000-00000000000a', v.k from (values
  ('e5030000-0000-4000-8000-000000000002', 'ai_channels.channels_connect'),
  ('e5030000-0000-4000-8000-000000000003', 'automations.whatsapp_view'),
  ('e5030000-0000-4000-8000-000000000003', 'automations.whatsapp_connect'),
  ('e5030000-0000-4000-8000-000000000004', 'ai_channels.conversations_view'),
  ('e5030000-0000-4000-8000-000000000006', 'ai_channels.channels_disconnect')) as v(id, k);
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select v.org::uuid, ('50300000-0000-4000-8000-0000000000' || v.u)::uuid, 'administrative', 'active', r.id
  from (values
    ('a5030000-0000-4000-8000-00000000000a', '01', null),
    ('a5030000-0000-4000-8000-00000000000a', '02', 'Liga canal'),
    ('a5030000-0000-4000-8000-00000000000a', '03', 'Liga WhatsApp'),
    ('a5030000-0000-4000-8000-00000000000a', '04', 'Vê conversas'),
    ('b5030000-0000-4000-8000-00000000000b', '05', null),
    ('a5030000-0000-4000-8000-00000000000a', '06', 'Desliga canal')
  ) as v(org, u, role)
  join public.roles r on r.organization_id = v.org::uuid
   and case when v.role is null then r.is_protected else r.name = v.role end;

create function pg_temp.act_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '50300000-0000-4000-8000-0000000000' || p_user, 'role', 'authenticated', 'aal', 'aal1')::text, true)
$$;
create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a5030000-0000-4000-8000-00000000000a'::uuid
$$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b5030000-0000-4000-8000-00000000000b'::uuid
$$;
-- 1 = WAHA desligado de A (com conversas), 2 = WAHA desligado de B, 3 = Telegram desligado de A,
-- 4 = WAHA ligado de A, 5 = WhatsApp oficial desligado de A.
create function pg_temp.ch(p text) returns uuid language sql immutable as $$
  select ('d5030000-0000-4000-8000-00000000000' || p)::uuid
$$;
-- Uma célula de texto; erro vira texto (cada asserção falha sozinha em vez de abortar o arquivo).
create function pg_temp.val(p_sql text) returns text language plpgsql as $$
declare
  v text;
begin
  execute p_sql into v;
  return v;
exception when others then
  return 'ERRO ' || sqlstate || ': ' || sqlerrm;
end;
$$;
-- 'ok' ou 'SQLSTATE mensagem'; no sucesso guarda o id e o token devolvidos.
create function pg_temp.reenable(p_org uuid, p_ch uuid) returns text language plpgsql as $$
declare
  r record;
begin
  execute 'select * from public.reenable_whatsapp_waha($1, $2)' into r using p_org, p_ch;
  perform set_config('t.id', r.channel_id::text, true);
  perform set_config('t.token', r.webhook_token, true);
  return 'ok';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end;
$$;
-- A linha inteira do canal, para provar que uma recusa não mexeu em nada.
create function pg_temp.row_of(p_ch uuid) returns text language sql security definer as $$
  select to_jsonb(c)::text from public.channels c where c.id = p_ch
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

update app.waha_servers set enabled = false;
insert into app.waha_servers (id, name, base_url, api_key_ciphertext, api_key_last4, max_sessions)
values ('f5030000-0000-4000-8000-000000000001', '503', 'http://waha503:3000', 'v1.aaa.bbb.C', 'ssss', 50);

insert into public.channels
  (id, organization_id, kind, name, status, external_id, webhook_token_hash, config,
   phone_e164, starting_since, health_restarts, paused_at, disabled_at, last_status_at)
select pg_temp.ch(v.n), v.org, v.kind, v.name, v.status, 'sessao-503-' || v.n, repeat(v.n, 64),
       '{"server_id":"f5030000-0000-4000-8000-0000000000ff","pacing":{"maxPerHour":7},"protection":{"dailyCap":40}}',
       '+35191000000' || v.n, now() - interval '1 day', 3, now() - interval '2 days',
       case when v.status = 'disabled' then now() - interval '1 day' end, now() - interval '1 day'
  from (values
    ('1', pg_temp.a(), 'whatsapp_waha', 'Recepção', 'disabled'),
    ('2', pg_temp.b(), 'whatsapp_waha', 'Balcão B', 'disabled'),
    ('3', pg_temp.a(), 'telegram', 'Telegram', 'disabled'),
    ('4', pg_temp.a(), 'whatsapp_waha', 'Segundo', 'connected'),
    ('5', pg_temp.a(), 'whatsapp_meta', 'Oficial', 'disabled')
  ) as v(n, org, kind, name, status);
insert into public.contacts (id, organization_id, address_kind, address)
select ('c5030000-0000-4000-8000-00000000000' || n)::uuid, pg_temp.a(), 'phone', '+35192000000' || n
  from unnest(array['1', '2']) as n;
insert into public.conversations (organization_id, channel_id, contact_id)
select pg_temp.a(), pg_temp.ch('1'), ('c5030000-0000-4000-8000-00000000000' || n)::uuid
  from unnest(array['1', '2']) as n;

select set_config('t.before1', pg_temp.row_of(pg_temp.ch('1')), true),
       set_config('t.before2', pg_temp.row_of(pg_temp.ch('2')), true);

-- ---------------------------------------------------------------------------
-- Esquema e privilégios
-- ---------------------------------------------------------------------------
select is(pg_temp.val($$ select concat_ws('|', p.prosecdef, array_to_string(p.proconfig, ','))
    from pg_proc p where p.oid = 'public.reenable_whatsapp_waha(uuid,uuid)'::regprocedure $$),
  't|search_path=""', 'security definer com search_path vazio');
select is(pg_temp.val($$ select concat_ws('|',
    has_function_privilege('authenticated', 'public.reenable_whatsapp_waha(uuid,uuid)', 'EXECUTE'),
    has_function_privilege('anon', 'public.reenable_whatsapp_waha(uuid,uuid)', 'EXECUTE'),
    has_function_privilege('public', 'public.reenable_whatsapp_waha(uuid,uuid)', 'EXECUTE'),
    has_function_privilege('service_role', 'public.reenable_whatsapp_waha(uuid,uuid)', 'EXECUTE')) $$),
  't|f|f|f', 'só authenticated executa');

-- ---------------------------------------------------------------------------
-- Permissão e isolamento
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('04');
select is(pg_temp.val($$ select count(*)::text from public.channels where id = pg_temp.ch('1') $$), '1',
  'o perfil de leitura enxerga o canal desligado');
select is(pg_temp.reenable(pg_temp.a(), pg_temp.ch('1')), '42501 forbidden', 'quem só lê não religa');
select pg_temp.act_as('06');
select is(pg_temp.reenable(pg_temp.a(), pg_temp.ch('1')), '42501 forbidden', 'quem só desliga não religa');
select pg_temp.act_as('05');
select is(pg_temp.reenable(pg_temp.a(), pg_temp.ch('1')), '42501 forbidden',
  'admin de B não religa passando o p_org de A');
select is(pg_temp.reenable(pg_temp.b(), pg_temp.ch('1')), '22023 channel_not_found',
  'admin de B não religa canal de A (p_org de B)');
select pg_temp.act_as('01');
select is(pg_temp.reenable(pg_temp.b(), pg_temp.ch('2')), '42501 forbidden', 'admin de A não religa canal de B');
select is(pg_temp.reenable(pg_temp.a(), pg_temp.ch('2')), '22023 channel_not_found',
  'admin de A não religa canal de B (p_org de A)');

-- ---------------------------------------------------------------------------
-- Canal errado
-- ---------------------------------------------------------------------------
select is(pg_temp.reenable(pg_temp.a(), pg_temp.ch(c)), '22023 channel_not_found', 'recusado: ' || label)
  from (values
    ('canal que não está desligado', '4'),
    ('canal de outro tipo', '3'),
    ('WhatsApp oficial', '5'),
    ('canal inexistente', '9')
  ) as t(label, c);

-- ---------------------------------------------------------------------------
-- Limite de canais e vaga no WAHA
-- ---------------------------------------------------------------------------
select is(pg_temp.reenable(pg_temp.a(), pg_temp.ch('1')), '22023 channel_limit_reached',
  'com o limite de 1 ocupado não religa');
reset role;
update public.channels set status = 'disabled' where id = pg_temp.ch('4');
update app.waha_servers set enabled = false where id = 'f5030000-0000-4000-8000-000000000001';
set local role authenticated;
select is(pg_temp.reenable(pg_temp.a(), pg_temp.ch('1')), '22023 no_waha_capacity', 'sem servidor ligado');
reset role;
-- A única vaga do servidor é de um canal de B.
update app.waha_servers set enabled = true, max_sessions = 1
 where id = 'f5030000-0000-4000-8000-000000000001';
update public.channels set status = 'connected',
       config = config || '{"server_id":"f5030000-0000-4000-8000-000000000001"}'
 where id = pg_temp.ch('2');
set local role authenticated;
select is(pg_temp.reenable(pg_temp.a(), pg_temp.ch('1')), '22023 no_waha_capacity',
  'vaga ocupada por outra clínica');
reset role;
update public.channels set status = 'disabled',
       config = current_setting('t.before2')::jsonb -> 'config'
 where id = pg_temp.ch('2');
update app.waha_servers set max_sessions = 50 where id = 'f5030000-0000-4000-8000-000000000001';
select is(pg_temp.row_of(pg_temp.ch('1')), current_setting('t.before1'),
  'nenhuma recusa mexeu no canal de A');
-- health_reset_at: a própria preparação acima religou B (status direto), e isso o carimba.
select is(pg_temp.row_of(pg_temp.ch('2'))::jsonb - 'updated_at' - 'last_status_at' - 'health_reset_at',
  current_setting('t.before2')::jsonb - 'updated_at' - 'last_status_at' - 'health_reset_at',
  'o canal de B continua como estava');

-- ---------------------------------------------------------------------------
-- Religar
-- ---------------------------------------------------------------------------
set local role authenticated;
select pg_temp.act_as('02');
select is(pg_temp.reenable(pg_temp.a(), pg_temp.ch('1')), 'ok', 'channels_connect religa');
reset role;
select is(current_setting('t.id', true), pg_temp.ch('1')::text, 'devolve o mesmo canal');
select is(pg_temp.val($$ select concat_ws('|', status, disabled_at is null, phone_e164 is null,
      starting_since is null, health_restarts, last_status_at > now() - interval '1 minute')
    from public.channels where id = pg_temp.ch('1') $$),
  'connecting|t|t|t|0|t', 'volta a conectar, com a saúde zerada');
select ok(current_setting('t.token', true) ~ '^[A-Za-z0-9_-]{43}$', 'devolve um token novo de 32 bytes');
select is(pg_temp.val($$ select webhook_token_hash from public.channels where id = pg_temp.ch('1') $$),
  encode(sha256(convert_to(current_setting('t.token', true), 'UTF8')), 'hex'),
  'no banco fica o sha256 do token novo (o antigo deixa de valer)');
select is(pg_temp.val($$ select concat_ws('|', name, external_id, paused_at is not null)
    from public.channels where id = pg_temp.ch('1') $$),
  'Recepção|sessao-503-1|t', 'mantém nome, sessão e a pausa do canal');
select is(pg_temp.val($$ select config::text from public.channels where id = pg_temp.ch('1') $$),
  '{"server_id":"f5030000-0000-4000-8000-000000000001","pacing":{"maxPerHour":7},"protection":{"dailyCap":40}}'::jsonb::text,
  'mantém proteção e ritmo; servidor é o que tem vaga');

set local role authenticated;
select pg_temp.act_as('04');
select is(pg_temp.val($$ select count(*)::text from public.conversations where channel_id = pg_temp.ch('1') $$),
  '2', 'as conversas do canal continuam');
select pg_temp.act_as('01');
select is(pg_temp.reenable(pg_temp.a(), pg_temp.ch('1')), '22023 channel_not_found',
  'canal já religado não religa de novo');

-- A outra permissão de ligar também religa (com folga no limite).
reset role;
update public.organizations set max_channels = 2 where id = pg_temp.a();
set local role authenticated;
select pg_temp.act_as('03');
select is(pg_temp.reenable(pg_temp.a(), pg_temp.ch('4')), 'ok', 'whatsapp_connect religa');

-- A trava de imutáveis soltou o hash (religar troca o token): quem barra são os GRANTs.
select throws_ok(
  $$ update public.channels set webhook_token_hash = repeat('f', 64) where id = pg_temp.ch('1') $$,
  '42501', null, 'authenticated não atualiza o hash do webhook direto');
reset role;
set local role service_role;
select throws_ok(
  $$ update public.channels set webhook_token_hash = repeat('f', 64) where id = pg_temp.ch('1') $$,
  '42501', null, 'service_role não atualiza o hash do webhook direto');
reset role;

select * from finish();
rollback;
