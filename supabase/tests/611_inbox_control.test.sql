-- Tarefa 2.4b (Onda 2): quem cuida da conversa. assign_conversation, set_ai_pause, resume_ai,
-- set_conversation_status, silêncio depois da resposta humana, conversation_events, filtros
-- "Aguardam pessoa" e "IA pausada", responsáveis por número, assinatura e opções de atendimento.
-- Cobre cada recusa de permissão e de outra clínica. Tudo em begin/rollback; now() é o mesmo do
-- começo ao fim, por isso os horários de pausa são comparados com igualdade.
begin;
select plan(98);

insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
  ('a6110000-0000-4000-8000-00000000000a', 'Clínica A', 'teste-611-a', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30),
  ('b6110000-0000-4000-8000-00000000000b', 'Clínica B', 'teste-611-b', 'PT', 'EUR', 'pt-PT',
   'Europe/Lisbon', 30);
select app.seed_default_roles(id) from public.organizations where slug like 'teste-611-%';

insert into auth.users (id, email)
select ('61100000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@teste611.local'
  from unnest(array['01','02','03','04','05','06','07']) as n;

-- 01 e 02 Recepção A (ver + responder) · 03 só ver A · 04 Recepção B (ver, responder, canal e
-- horários de B) · 05 sem conversas A · 06 Gestão A (canal e horários, sem conversas) ·
-- 07 A inativo, com perfil de recepção.
insert into public.roles (id, organization_id, name) values
  ('c6110000-0000-4000-8000-000000000001', 'a6110000-0000-4000-8000-00000000000a', 'Recepção'),
  ('c6110000-0000-4000-8000-000000000003', 'a6110000-0000-4000-8000-00000000000a', 'Leitura'),
  ('c6110000-0000-4000-8000-000000000004', 'b6110000-0000-4000-8000-00000000000b', 'Recepção'),
  ('c6110000-0000-4000-8000-000000000005', 'a6110000-0000-4000-8000-00000000000a', 'Sem conversas'),
  ('c6110000-0000-4000-8000-000000000006', 'a6110000-0000-4000-8000-00000000000a', 'Gestão');
insert into public.role_permissions (role_id, organization_id, permission_key)
select ('c6110000-0000-4000-8000-0000000000' || n)::uuid, o::uuid, k from (values
  ('01', 'a6110000-0000-4000-8000-00000000000a', 'ai_channels.conversations_view'),
  ('01', 'a6110000-0000-4000-8000-00000000000a', 'ai_channels.conversations_reply'),
  ('03', 'a6110000-0000-4000-8000-00000000000a', 'ai_channels.conversations_view'),
  ('04', 'b6110000-0000-4000-8000-00000000000b', 'ai_channels.conversations_view'),
  ('04', 'b6110000-0000-4000-8000-00000000000b', 'ai_channels.conversations_reply'),
  ('04', 'b6110000-0000-4000-8000-00000000000b', 'ai_channels.channels_connect'),
  ('04', 'b6110000-0000-4000-8000-00000000000b', 'clinic_settings.hours_view'),
  ('04', 'b6110000-0000-4000-8000-00000000000b', 'clinic_settings.hours_edit'),
  ('06', 'a6110000-0000-4000-8000-00000000000a', 'ai_channels.channels_connect'),
  ('06', 'a6110000-0000-4000-8000-00000000000a', 'clinic_settings.hours_view'),
  ('06', 'a6110000-0000-4000-8000-00000000000a', 'clinic_settings.hours_edit')
) v(n, o, k);
insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
select o::uuid, ('61100000-0000-4000-8000-0000000000' || u)::uuid, 'administrative', s,
       ('c6110000-0000-4000-8000-0000000000' || role)::uuid
  from (values
    ('01', 'a6110000-0000-4000-8000-00000000000a', '01', 'active'),
    ('02', 'a6110000-0000-4000-8000-00000000000a', '01', 'active'),
    ('03', 'a6110000-0000-4000-8000-00000000000a', '03', 'active'),
    ('04', 'b6110000-0000-4000-8000-00000000000b', '04', 'active'),
    ('05', 'a6110000-0000-4000-8000-00000000000a', '05', 'active'),
    ('06', 'a6110000-0000-4000-8000-00000000000a', '06', 'active'),
    ('07', 'a6110000-0000-4000-8000-00000000000a', '01', 'inactive'),
    -- 03 também trabalha na clínica B: não pode aparecer duas vezes na lista de A.
    ('03', 'b6110000-0000-4000-8000-00000000000b', '04', 'active')) v(u, o, role, s);
insert into public.user_profiles (user_id, full_name, preferred_name) values
  ('61100000-0000-4000-8000-000000000001', 'Rita Exemplo', 'Rita'),
  ('61100000-0000-4000-8000-000000000002', 'bruno exemplo', '  ')
on conflict (user_id) do update set full_name = excluded.full_name,
  preferred_name = excluded.preferred_name;

create function pg_temp.a() returns uuid language sql immutable as $$
  select 'a6110000-0000-4000-8000-00000000000a'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$
  select 'b6110000-0000-4000-8000-00000000000b'::uuid $$;
create function pg_temp.id(p text) returns uuid language sql immutable as $$
  select ('f6110000-0000-4000-8000-0000000000' || p)::uuid $$;
create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('61100000-0000-4000-8000-0000000000' || p)::uuid $$;

insert into public.channels (id, organization_id, kind, name, status, webhook_token_hash) values
  (pg_temp.id('d1'), pg_temp.a(), 'whatsapp_waha', 'Recepção', 'connected', repeat('5', 64)),
  (pg_temp.id('db'), pg_temp.b(), 'whatsapp_waha', 'B', 'connected', repeat('6', 64));
insert into public.contacts (id, organization_id, address_kind, address, display_name)
select pg_temp.id('2' || right(n, 1)), pg_temp.a(), 'phone', '+3519100001' || n, 'Contato ' || n
  from unnest(array['11','12','13','14','15','16']) n;
insert into public.contacts (id, organization_id, address_kind, address, display_name) values
  (pg_temp.id('cb'), pg_temp.b(), 'phone', '+351910000199', 'De B');
-- 11 e 12 livres · 13 encerrada · 14 livre (silêncio) · 15 e 16 passagem para pessoa.
insert into public.conversations (id, organization_id, channel_id, contact_id, status,
  handoff_at, last_message_at)
select pg_temp.id(n), pg_temp.a(), pg_temp.id('d1'), pg_temp.id('2' || right(n, 1)),
       case when n = '13' then 'closed' else 'open' end,
       case when n in ('15', '16') then now() - interval '1 hour' end,
       now() - (n::int || ' minutes')::interval
  from unnest(array['11','12','13','14','15','16']) n;
insert into public.conversations (id, organization_id, channel_id, contact_id, status) values
  (pg_temp.id('1b'), pg_temp.b(), pg_temp.id('db'), pg_temp.id('cb'), 'open');
insert into public.messages (id, organization_id, conversation_id, direction, author_kind,
  message_text, status, created_at) values
  (pg_temp.id('e1'), pg_temp.a(), pg_temp.id('11'), 'in', 'contact', 'Bom dia', 'received',
   now() - interval '1 hour');

create function pg_temp.act_as(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '61100000-0000-4000-8000-0000000000' || u, 'role', 'authenticated')::text, true) $$;
create function pg_temp.code(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate || ':' || sqlerrm;
end;
$$;
-- Eventos da conversa, na ordem em que aconteceram (security definer do teste: lê direto).
create function pg_temp.ev(p text) returns text language sql security definer as $$
  select coalesce(string_agg(e.kind, ',' order by e.created_at, e.id), '')
    from public.conversation_events e where e.conversation_id = pg_temp.id(p) $$;
create function pg_temp.st(p text) returns text language sql security definer as $$
  select concat_ws('|', v.status, coalesce(right(v.assigned_user_id::text, 2), '-'),
                   case when v.ai_paused_indefinitely then 'sempre'
                        when v.ai_paused_until is null then 'ativa'
                        else (extract(epoch from v.ai_paused_until - now()) / 60)::int::text end,
                   case when v.handoff_at is null then 'sem' else 'passagem' end)
    from public.conversations v where v.id = pg_temp.id(p) $$;
create function pg_temp.names(p_filter text) returns text language sql as $$
  select coalesce(string_agg(shown_name, ',' order by shown_name), '')
    from public.inbox_list(pg_temp.a(), p_filter, null, null, null, 50) $$;
grant execute on function pg_temp.a(), pg_temp.b(), pg_temp.id(text), pg_temp.u(text),
  pg_temp.act_as(text), pg_temp.code(text), pg_temp.ev(text), pg_temp.st(text),
  pg_temp.names(text) to authenticated, service_role;

set local role authenticated;

-- ---------------------------------------------------------------- recusas
select pg_temp.act_as('03');
select is(pg_temp.code($$ select public.assign_conversation(pg_temp.a(), pg_temp.id('11'), pg_temp.u('01'), null) $$),
  '42501:forbidden', 'só ver: não atribui');
select is(pg_temp.code($$ select public.set_ai_pause(pg_temp.a(), pg_temp.id('11'), 30) $$),
  '42501:forbidden', 'só ver: não pausa');
select is(pg_temp.code($$ select public.resume_ai(pg_temp.a(), pg_temp.id('11')) $$),
  '42501:forbidden', 'só ver: não devolve');
select is(pg_temp.code($$ select public.set_conversation_status(pg_temp.a(), pg_temp.id('11'), 'closed', false) $$),
  '42501:forbidden', 'só ver: não encerra');
select pg_temp.act_as('04');
select is(pg_temp.code($$ select public.assign_conversation(pg_temp.a(), pg_temp.id('11'), pg_temp.u('04'), null) $$),
  '42501:forbidden', 'B não atribui em A');
select is(pg_temp.code($$ select public.set_ai_pause(pg_temp.a(), pg_temp.id('11'), 30) $$),
  '42501:forbidden', 'B não pausa em A');
select is(pg_temp.code($$ select public.resume_ai(pg_temp.a(), pg_temp.id('11')) $$),
  '42501:forbidden', 'B não devolve em A');
select is(pg_temp.code($$ select public.set_conversation_status(pg_temp.a(), pg_temp.id('11'), 'closed', false) $$),
  '42501:forbidden', 'B não encerra em A');
select is(pg_temp.code($$ select public.assign_conversation(pg_temp.b(), pg_temp.id('11'), pg_temp.u('04'), null) $$),
  '22023:conversation_not_found', 'B não atribui conversa de A pelo id');
select is(pg_temp.code($$ select public.set_ai_pause(pg_temp.b(), pg_temp.id('11'), 30) $$),
  '22023:conversation_not_found', 'B não pausa conversa de A pelo id');
select is(pg_temp.code($$ select public.resume_ai(pg_temp.b(), pg_temp.id('11')) $$),
  '22023:conversation_not_found', 'B não devolve conversa de A pelo id');
select is(pg_temp.code($$ select public.set_conversation_status(pg_temp.b(), pg_temp.id('11'), 'closed', false) $$),
  '22023:conversation_not_found', 'B não encerra conversa de A pelo id');
select is(pg_temp.st('11'), 'open|-|ativa|sem', 'e nada mudou em A');

-- ---------------------------------------------------------------- assumir e transferir
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.assign_conversation(pg_temp.a(), pg_temp.id('11'), pg_temp.u('01'), null) $$),
  'ok', 'assume a livre');
select is(pg_temp.st('11'), 'open|01|sempre|sem', 'quem assume cala a IA até devolver');
select public.assign_conversation(pg_temp.a(), pg_temp.id('11'), pg_temp.u('01'), null);
select is(pg_temp.ev('11'), 'claimed', 'assumir o que já é meu não grava de novo');
select pg_temp.act_as('02');
select is(pg_temp.code($$ select public.assign_conversation(pg_temp.a(), pg_temp.id('11'), pg_temp.u('02'), null) $$),
  'P0001:assignment_conflict', 'assumir a ocupada (tela velha) recusa');
select is(pg_temp.code($$ select public.assign_conversation(pg_temp.a(), pg_temp.id('11'), pg_temp.u('02'), pg_temp.u('02')) $$),
  'P0001:assignment_conflict', 'dizer o dono errado recusa');
select is(pg_temp.code($$ select public.assign_conversation(pg_temp.a(), pg_temp.id('11'), null, null) $$),
  'P0001:assignment_conflict', 'soltar sem saber o dono recusa');
select is(pg_temp.code($$ select public.assign_conversation(pg_temp.a(), pg_temp.id('11'), pg_temp.u('02'), pg_temp.u('01')) $$),
  'ok', 'tira do colega dizendo quem era');
select is(pg_temp.code($$ select public.assign_conversation(pg_temp.a(), pg_temp.id('11'), pg_temp.u('01'), pg_temp.u('02')) $$),
  'ok', 'transfere');
select is(pg_temp.ev('11'), 'claimed,claimed,transferred', 'um evento por gesto');
select is((select count(*)::int from public.conversation_events where kind = 'transferred'
    and actor_user_id = pg_temp.u('02') and target_user_id = pg_temp.u('01')), 1,
  'quem transferiu e para quem');
select is(pg_temp.code($$ select public.assign_conversation(pg_temp.a(), pg_temp.id('11'), pg_temp.u('04'), pg_temp.u('01')) $$),
  '22023:assignee_invalid', 'destino de outra clínica');
select is(pg_temp.code($$ select public.assign_conversation(pg_temp.a(), pg_temp.id('11'), pg_temp.u('05'), pg_temp.u('01')) $$),
  '22023:assignee_invalid', 'destino sem conversations_view');
select is(pg_temp.code($$ select public.assign_conversation(pg_temp.a(), pg_temp.id('11'), pg_temp.u('07'), pg_temp.u('01')) $$),
  '22023:assignee_invalid', 'destino inativo');
select is(pg_temp.code($$ select public.assign_conversation(pg_temp.a(), pg_temp.id('11'), null, pg_temp.u('01')) $$),
  'ok', 'solta dizendo quem era');
select is(pg_temp.st('11'), 'open|-|ativa|sem', 'soltar sem passagem devolve a IA');
select public.assign_conversation(pg_temp.a(), pg_temp.id('15'), pg_temp.u('02'), null);
select public.assign_conversation(pg_temp.a(), pg_temp.id('15'), null, pg_temp.u('02'));
select is(pg_temp.st('15'), 'open|-|sempre|passagem', 'soltar com pedido de pessoa em aberto mantém a IA calada');
select public.assign_conversation(pg_temp.a(), pg_temp.id('13'), pg_temp.u('02'), null);
select is(pg_temp.st('13'), 'open|02|sempre|sem', 'assumir uma encerrada reabre');

-- ---------------------------------------------------------------- pausar
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.set_ai_pause(pg_temp.a(), pg_temp.id('12'), 0) $$),
  '22023:invalid_duration', 'duração zero');
select is(pg_temp.code($$ select public.set_ai_pause(pg_temp.a(), pg_temp.id('12'), -30) $$),
  '22023:invalid_duration', 'duração negativa');
select is(pg_temp.code($$ select public.set_ai_pause(pg_temp.a(), pg_temp.id('12'), 45) $$),
  '22023:invalid_duration', 'só 30, 120 ou até devolver');
select public.set_ai_pause(pg_temp.a(), pg_temp.id('12'), 30);
select is(pg_temp.st('12'), 'open|-|30|sem', 'pausa com prazo não põe responsável: a IA volta no prazo');
select public.set_ai_pause(pg_temp.a(), pg_temp.id('12'), 30);
select is(pg_temp.ev('12'), 'ai_paused', 'duplo clique: um evento só');
select pg_temp.act_as('02');
select public.set_ai_pause(pg_temp.a(), pg_temp.id('12'), 120);
select is(pg_temp.st('12'), 'open|-|120|sem', 'aumenta a pausa');
select public.set_ai_pause(pg_temp.a(), pg_temp.id('12'), 30);
select is(pg_temp.st('12'), 'open|-|120|sem', 'pausa menor não encurta');
select public.set_ai_pause(pg_temp.a(), pg_temp.id('12'), null);
select is(pg_temp.st('12'), 'open|02|sempre|sem', 'até eu devolver: quem clicou fica responsável');
select public.set_ai_pause(pg_temp.a(), pg_temp.id('12'), 120);
select is(pg_temp.st('12'), 'open|02|sempre|sem', 'até devolver não é encurtada');
select is(pg_temp.ev('12'), 'ai_paused,ai_paused,ai_paused', 'só o que mudou vira evento');

-- ---------------------------------------------------------------- devolver
select public.resume_ai(pg_temp.a(), pg_temp.id('12'));
select is(pg_temp.st('12'), 'open|-|ativa|sem', 'devolver solta o responsável');
select public.resume_ai(pg_temp.a(), pg_temp.id('12'));
select is(pg_temp.ev('12'), 'ai_paused,ai_paused,ai_paused,ai_resumed', 'devolver duas vezes: um evento');
select public.resume_ai(pg_temp.a(), pg_temp.id('15'));
select is(pg_temp.st('15'), 'open|-|ativa|sem', 'devolver limpa o pedido de pessoa');
reset role;
update public.conversations set ai_paused_until = now() - interval '1 minute'
 where id = pg_temp.id('14');
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.resume_ai(pg_temp.a(), pg_temp.id('14')) $$), 'ok',
  'pausa vencida: devolver não falha');
select is(pg_temp.ev('14'), '', 'nem grava evento');

-- ---------------------------------------------------------------- silêncio da resposta humana
select public.reply_in_conversation(pg_temp.a(), pg_temp.id('14'), 'oi', 'k1');
select is(pg_temp.st('14'), 'open|-|5|sem', 'quem não é o responsável pausa 5 min');
reset role;
update public.conversations set ai_paused_until = now() + interval '2 hours'
 where id = pg_temp.id('14');
set local role authenticated;
select pg_temp.act_as('02');
select public.reply_in_conversation(pg_temp.a(), pg_temp.id('14'), 'oi', 'k2');
select is(pg_temp.st('14'), 'open|-|120|sem', 'pausa maior não é encurtada');
reset role;
update public.conversations set ai_paused_until = now() + interval '1 minute'
 where id = pg_temp.id('14');
set local role authenticated;
select pg_temp.act_as('02');
select public.reply_in_conversation(pg_temp.a(), pg_temp.id('14'), 'oi', 'k3');
select is(pg_temp.st('14'), 'open|-|5|sem', 'janela de 5 min renovada');
reset role;
update public.conversations set ai_paused_until = null where id = pg_temp.id('14');
set local role authenticated;
select pg_temp.act_as('02');
select public.reply_in_conversation(pg_temp.a(), pg_temp.id('14'), 'oi', 'k3');
select is(pg_temp.st('14'), 'open|-|ativa|sem', 'reenvio da mesma chave não renova o silêncio');
reset role;
update public.conversations set assigned_user_id = pg_temp.u('01') where id = pg_temp.id('14');
set local role authenticated;
select pg_temp.act_as('02');
select public.reply_in_conversation(pg_temp.a(), pg_temp.id('14'), 'oi', 'k4');
select is(pg_temp.st('14'), 'open|01|5|sem', 'resposta de outra pessoa não vira "até devolver"');
select pg_temp.act_as('01');
select public.reply_in_conversation(pg_temp.a(), pg_temp.id('14'), 'oi', 'k5');
select is(pg_temp.st('14'), 'open|01|sempre|sem', 'resposta do responsável pausa até devolver');
select pg_temp.act_as('02');
select public.reply_in_conversation(pg_temp.a(), pg_temp.id('14'), 'oi', 'k6');
select is(pg_temp.st('14'), 'open|01|sempre|sem', 'e outra pessoa não a encurta');
select is(pg_temp.ev('14'), '', 'responder não grava evento');

-- ---------------------------------------------------------------- encerrar e reabrir
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.set_conversation_status(pg_temp.a(), pg_temp.id('14'), 'archived', false) $$),
  '22023:invalid_status', 'estado desconhecido');
select public.set_conversation_status(pg_temp.a(), pg_temp.id('14'), 'closed', false);
select is(pg_temp.st('14'), 'closed|01|sempre|sem', 'encerrar não solta nem devolve');
select public.set_conversation_status(pg_temp.a(), pg_temp.id('14'), 'closed', true);
select is(pg_temp.ev('14'), 'closed', 'encerrar a encerrada não faz nada');
select is(pg_temp.code($$ select public.set_ai_pause(pg_temp.a(), pg_temp.id('14'), 30) $$),
  'P0001:conversation_closed', 'encerrada não se pausa');
select public.set_conversation_status(pg_temp.a(), pg_temp.id('14'), 'open', false);
select is(pg_temp.st('14'), 'open|01|sempre|sem', 'reabrir');
select public.set_conversation_status(pg_temp.a(), pg_temp.id('14'), 'closed', true);
select is(pg_temp.st('14'), 'closed|-|ativa|sem', 'encerrar devolvendo à IA');
select is(pg_temp.ev('14'), 'closed,reopened,ai_resumed,closed', 'devolve antes de encerrar');
select public.set_conversation_status(pg_temp.a(), pg_temp.id('11'), 'closed', true);
select is(pg_temp.ev('11'), 'claimed,claimed,transferred,released,closed',
  'sem nada a devolver: só o encerramento');

-- ---------------------------------------------------------------- fio e filtros
select pg_temp.act_as('03');
select results_eq(
  $$ select event_kind, direction, author_name, target_name
       from public.inbox_thread(pg_temp.a(), pg_temp.id('11'), null, 50)
      where event_kind = 'transferred' or event_kind is null $$,
  $$ values ('transferred', null::text, 'bruno exemplo', 'Rita'),
            (null::text, 'in', null::text, null::text) $$,
  'o fio intercala os eventos com os nomes, mais novos primeiro');
select is((select count(*)::int from public.inbox_thread(pg_temp.a(), pg_temp.id('11'), null, 2)), 2,
  'o limite vale para mensagens e eventos juntos');
select is(pg_temp.names('waiting_human'), 'Contato 16', 'aguardam pessoa: aberta, sem resposta');
reset role;
insert into public.messages (organization_id, conversation_id, direction, author_kind,
  author_user_id, message_text, status) values
  (pg_temp.a(), pg_temp.id('16'), 'out', 'user', pg_temp.u('01'), 'não saiu', 'failed');
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.names('waiting_human'), 'Contato 16', 'resposta que falhou não conta');
select results_eq(
  $$ select waiting_human, ai_paused_until is null, ai_paused_indefinitely
       from public.inbox_conversation(pg_temp.a(), pg_temp.id('16')) $$,
  $$ values (true, true, false) $$, 'o cabeçalho traz o estado da IA e da espera');
select is((public.inbox_counts(pg_temp.a(), null) ->> 'waiting_human')::int, 1, 'contagem de espera');
select public.reply_in_conversation(pg_temp.a(), pg_temp.id('16'), 'já vou', 'k7');
select is(pg_temp.names('waiting_human'), '', 'respondida pela equipe sai da espera');
select is(pg_temp.names('ai_paused'), 'Contato 13,Contato 16', 'filtro IA pausada');
select is((public.inbox_counts(pg_temp.a(), null) ->> 'ai_paused')::int, 2, 'contagem de pausadas');

-- ---------------------------------------------------------------- leitura das tabelas novas
select pg_temp.act_as('04');
select is((select count(*)::int from public.conversation_events
  where organization_id = pg_temp.a()), 0, 'B não lê os eventos de A');
select is(pg_temp.code($$ select * from public.inbox_thread(pg_temp.a(), pg_temp.id('11'), null, 50) $$),
  '42501:forbidden', 'B não lê o fio de A');
select pg_temp.act_as('05');
select is((select count(*)::int from public.conversation_events), 0, 'sem conversations_view não lê');
select pg_temp.act_as('01');
select is(pg_temp.code($$ insert into public.conversation_events (organization_id, conversation_id,
  kind) values (pg_temp.a(), pg_temp.id('11'), 'closed') $$),
  '42501:permission denied for table conversation_events', 'ninguém escreve evento direto');
reset role;
select is(pg_temp.code($$ insert into public.conversation_events (organization_id, conversation_id,
  kind) values (pg_temp.b(), pg_temp.id('11'), 'closed') $$) like '23503:%', true,
  'evento de uma clínica não aponta para conversa de outra');
set local role authenticated;

-- ---------------------------------------------------------------- quem pode receber
select pg_temp.act_as('06');
select is((select string_agg(coalesce(name, '-'), ',' order by name collate "C") from public.conversation_assignees(pg_temp.a())),
  'Rita,bruno exemplo,-',
  'só membros ativos da clínica com conversations_view, uma vez, sem e-mail');
select pg_temp.act_as('05');
select is(pg_temp.code($$ select * from public.conversation_assignees(pg_temp.a()) $$),
  '42501:forbidden', 'sem conversas nem canal não lista a equipe');
select pg_temp.act_as('04');
select is(pg_temp.code($$ select * from public.conversation_assignees(pg_temp.a()) $$),
  '42501:forbidden', 'B não lista a equipe de A');

-- ---------------------------------------------------------------- responsáveis por número
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.set_channel_responsibles(pg_temp.a(), pg_temp.id('d1'), '{}') $$),
  '42501:forbidden', 'sem editar canal não mexe nos responsáveis');
select pg_temp.act_as('04');
select is(pg_temp.code($$ select public.set_channel_responsibles(pg_temp.a(), pg_temp.id('d1'), '{}') $$),
  '42501:forbidden', 'B não mexe nos responsáveis de A');
select is(pg_temp.code($$ select public.set_channel_responsibles(pg_temp.b(), pg_temp.id('d1'), '{}') $$),
  '22023:channel_not_found', 'canal de A pedido como B');
select pg_temp.act_as('06');
select is(pg_temp.code($$ select public.set_channel_responsibles(pg_temp.a(), pg_temp.id('d1'),
  array[pg_temp.u('01'), pg_temp.u('04')]) $$), '22023:assignee_invalid', 'membro de outra clínica');
select is(pg_temp.code($$ select public.set_channel_responsibles(pg_temp.a(), pg_temp.id('d1'),
  array[pg_temp.u('05')]) $$), '22023:assignee_invalid', 'sem conversations_view');
select public.set_channel_responsibles(pg_temp.a(), pg_temp.id('d1'),
  array[pg_temp.u('01'), pg_temp.u('02'), pg_temp.u('01')]);
select is((select count(*)::int from public.channel_responsibles), 2, 'repetido não duplica');
select pg_temp.act_as('04');
select is((select count(*)::int from public.channel_responsibles), 0, 'B não lê a lista de A');
select pg_temp.act_as('06');
select public.set_channel_responsibles(pg_temp.a(), pg_temp.id('d1'), '{}');
select is((select count(*)::int from public.channel_responsibles), 0, 'lista vazia limpa');

-- ---------------------------------------------------------------- opções e assinatura
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.set_service_settings(pg_temp.a(), true, 10) $$),
  '42501:forbidden', 'recepção não muda as opções');
select pg_temp.act_as('04');
select is(pg_temp.code($$ select public.set_service_settings(pg_temp.a(), true, 10) $$),
  '42501:forbidden', 'B não muda as opções de A');
select pg_temp.act_as('06');
select is(pg_temp.code($$ select public.set_service_settings(pg_temp.a(), true, 241) $$),
  '22023:invalid_wait', 'espera fora de 0 a 240');
reset role;
create temp table sent as
  select m.id from public.messages m where m.idempotency_key like 'ui:%:k7';
grant select on sent to authenticated, service_role;
select is(public.send_context(pg_temp.a(), (select id from sent)) ->> 'signatureName', null,
  'assinatura desligada por padrão');
set local role authenticated;
select pg_temp.act_as('06');
select public.set_service_settings(pg_temp.a(), true, 10);
reset role;
select is(public.send_context(pg_temp.a(), (select id from sent)) ->> 'signatureName', 'Rita',
  'ligada: o nome de quem escreveu');
select results_eq(
  $$ select m.message_text, (public.send_context(pg_temp.a(), m.id) ->> 'teamWaitMinutes')::int
       from public.messages m where m.id = (select id from sent) $$,
  $$ values ('já vou', 10) $$, 'o histórico fica sem a assinatura e a espera vale');
insert into public.messages (id, organization_id, conversation_id, direction, author_kind,
  author_user_id, message_text, status) values (pg_temp.id('e9'), pg_temp.a(), pg_temp.id('16'),
  'out', 'agent', pg_temp.u('01'), 'Sou a IA', 'queued');
select is(public.send_context(pg_temp.a(), pg_temp.id('e9')) ->> 'signatureName', null,
  'a IA não assina por aqui');

-- ---------------------------------------------------------------- achados da revisão cega
-- Cinco gestos travam a linha antes de ler: sem a trava, duas pessoas "assumiam" a mesma livre.
reset role;
select is((select count(*)::int from unnest(array['assign_conversation', 'set_ai_pause', 'resume_ai',
      'set_conversation_status', 'set_channel_responsibles']) f
    join pg_proc p on p.proname = f and p.pronamespace = 'public'::regnamespace
   where p.prosrc ~ 'for update'), 5, 'as cinco funções travam a linha que leem');
-- Duplo clique em duas transações: o segundo chega segundos depois e não é pausa maior.
update public.conversations set assigned_user_id = null, ai_paused_indefinitely = false,
  ai_paused_until = now() + interval '29 minutes 50 seconds' where id = pg_temp.id('16');
delete from public.conversation_events where conversation_id = pg_temp.id('16');
set local role authenticated;
select pg_temp.act_as('01');
select public.set_ai_pause(pg_temp.a(), pg_temp.id('16'), 30);
select is(pg_temp.ev('16'), '', 'duplo clique segundos depois não grava outra pausa');
-- Responsável inativado não impede pausar.
reset role;
update public.conversations set assigned_user_id = pg_temp.u('02') where id = pg_temp.id('16');
update public.memberships set status = 'inactive'
 where organization_id = pg_temp.a() and user_id = pg_temp.u('02');
set local role authenticated;
select pg_temp.act_as('01');
select is(pg_temp.code($$ select public.set_ai_pause(pg_temp.a(), pg_temp.id('16'), 120) $$), 'ok',
  'pausa com o responsável inativado');
-- Soltar uma encerrada reabre, e a reabertura fica no fio.
reset role;
update public.conversations set status = 'closed' where id = pg_temp.id('13');
delete from public.conversation_events where conversation_id = pg_temp.id('13');
set local role authenticated;
select pg_temp.act_as('01');
select public.assign_conversation(pg_temp.a(), pg_temp.id('13'), null,
  (select c.assignee_id from public.inbox_conversation(pg_temp.a(), pg_temp.id('13')) c));
select is(pg_temp.ev('13'), 'reopened,released', 'gesto que reabre grava a reabertura');

-- Responder a uma encerrada também a reabre.
reset role;
update public.conversations set status = 'closed' where id = pg_temp.id('13');
delete from public.conversation_events where conversation_id = pg_temp.id('13');
set local role authenticated;
select pg_temp.act_as('01');
select public.reply_in_conversation(pg_temp.a(), pg_temp.id('13'), 'oi', 'k-reabre');
select is(pg_temp.ev('13'), 'reopened', 'responder a encerrada grava a reabertura');

select * from finish();
rollback;
