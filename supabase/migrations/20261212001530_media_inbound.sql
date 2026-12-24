-- Tarefa 2.1r (Onda 2), PR A: mídia recebida no WhatsApp é guardada e aparece na conversa.
--
--  - messages ganha as colunas da mídia guardada (caminho, tipo, tamanho, nome), da transcrição (PR B),
--    da retenção (PR E), da apagada e da editada (PR C). Todas anuláveis. message_text, media_kind e
--    media_meta continuam imutáveis (zz_guard_immutable_keys): por isso a transcrição, a edição e a
--    revogação moram em colunas próprias. As colunas da mídia guardada são gravadas UMA vez, pela função
--    abaixo (a regra está na função, não no gatilho: o gatilho recusa até nulo -> valor).
--  - Bucket privado conversation-media (50 MB), sem política para authenticated: só o app e o worker,
--    com a chave de serviço, falam com ele.
--  - Tipo de job media_persist (baixar do WAHA da clínica e guardar).
--  - A ingestão ganha URL, tipo e nome da mídia e pede a guarda na MESMA gravação da mensagem: o job só
--    nasce se a mensagem nasceu (reenvio do provedor = duplicado = nenhum job novo). A URL do WAHA vai só
--    no payload do job, nunca em messages (o navegador lê a tabela).

-- ---------------------------------------------------------------------------
-- Colunas de messages
-- ---------------------------------------------------------------------------
alter table public.messages
  add column media_storage_path text check (char_length(media_storage_path) <= 300),
  add column media_mime text check (char_length(media_mime) <= 150),
  add column media_size_bytes bigint check (media_size_bytes between 1 and 52428800),
  add column media_filename text check (char_length(media_filename) between 1 and 255),
  add column media_derived_text text,
  add column media_derived_status text
    check (media_derived_status in ('pending', 'ready', 'failed', 'skipped')),
  add column media_expired_at timestamptz,
  add column revoked_at timestamptz,
  add column revoked_by text check (revoked_by in ('contact', 'team')),
  add column edited_at timestamptz,
  add column edited_text text check (char_length(edited_text) <= 8010);

comment on column public.messages.media_storage_path is
  'Caminho da mídia no bucket conversation-media: <clínica>/<conversa>/<mensagem>.<ext>. Gravado uma vez por message_media_stored.';
comment on column public.messages.media_expired_at is
  'Quando a política de retenção apagou a mídia (PR E): a bolha avisa e a rota responde 410.';

-- ---------------------------------------------------------------------------
-- Bucket privado do Storage (sem o contêiner a migration avisa e segue: o README.txt tem o insert)
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is null then
    raise notice 'conversation-media: storage.buckets ainda não existe (suba o contêiner storage e crie o bucket "conversation-media" como diz o README.txt (seção Mídia do WhatsApp): a migration não roda de novo)';
  else
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('conversation-media', 'conversation-media', false, 52428800)
    on conflict (id) do nothing;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Tipo de job
-- ---------------------------------------------------------------------------
alter table app.jobs drop constraint jobs_kind_check;
alter table app.jobs add constraint jobs_kind_check check (kind in (
  'agent_turn', 'send_message', 'memory_compact', 'kb_index', 'auto_message_scan',
  'auto_message', 'followup_step', 'followup_scan', 'channel_health', 'auto_return',
  'media_persist'));

-- ---------------------------------------------------------------------------
-- Ingestão: a mesma função de 000100 com três parâmetros novos (opcionais) e o pedido de guarda.
-- Mídia sem arquivo (localização, contato) e mensagem sem URL não pedem nada.
-- ---------------------------------------------------------------------------
drop function public.ingest_inbound_message(uuid, text, text, text, text, text, text, jsonb,
  timestamptz, boolean);

create function public.ingest_inbound_message(
  p_channel_id uuid,
  p_address_kind text,
  p_address text,
  p_display_name text,
  p_external_id text,
  p_text text,
  p_media_kind text,
  p_media_meta jsonb,
  p_sent_at timestamptz,
  p_opt_out_marketing boolean,
  p_media_url text default null,
  p_media_mime text default null,
  p_media_filename text default null
)
returns table (message_id uuid, conversation_id uuid, contact_id uuid, duplicate boolean)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_org uuid;
  v_status text;
  v_variants text[];
  v_contact uuid;
  v_conv uuid;
  v_msg uuid;
  v_text text := p_text;
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  select c.organization_id, c.status into v_org, v_status
    from public.channels c where c.id = p_channel_id
    for share;
  if not found or v_status = 'disabled' then
    return query select null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  v_variants := case when p_address_kind = 'phone' then app.phone_variants(p_address)
                     else array[p_address] end;

  -- Contato: a grafia canônica (com o 9) tem prioridade se já existirem as duas.
  select ct.id into v_contact from public.contacts ct
   where ct.organization_id = v_org and ct.address_kind = p_address_kind
     and ct.address = any (v_variants)
   order by (ct.address = v_variants[1]) desc
   limit 1;
  if v_contact is null then
    insert into public.contacts (organization_id, address_kind, address, display_name)
    values (v_org, p_address_kind, v_variants[1], nullif(btrim(p_display_name), ''))
    on conflict (organization_id, address_kind, address) do nothing
    returning id into v_contact;
    if v_contact is null then
      select ct.id into v_contact from public.contacts ct
       where ct.organization_id = v_org and ct.address_kind = p_address_kind
         and ct.address = v_variants[1];
    end if;
  end if;

  update public.contacts ct set
    display_name = coalesce(ct.display_name, nullif(btrim(p_display_name), '')),
    opt_out_marketing_at = coalesce(ct.opt_out_marketing_at,
                                    case when p_opt_out_marketing then now() end)
   where ct.id = v_contact and ct.organization_id = v_org;

  select v.id into v_conv from public.conversations v
   where v.organization_id = v_org and v.channel_id = p_channel_id and v.contact_id = v_contact;
  if v_conv is null then
    insert into public.conversations (organization_id, channel_id, contact_id)
    values (v_org, p_channel_id, v_contact)
    on conflict (organization_id, channel_id, contact_id) do nothing
    returning id into v_conv;
    if v_conv is null then
      select v.id into v_conv from public.conversations v
       where v.organization_id = v_org and v.channel_id = p_channel_id
         and v.contact_id = v_contact;
    end if;
  end if;

  if char_length(v_text) > 8000 then
    v_text := left(v_text, 8000) || '…[cortado]';
  end if;

  insert into public.messages (organization_id, conversation_id, direction, author_kind,
                               message_text, media_kind, media_meta, external_id, status, sent_at)
  values (v_org, v_conv, 'in', 'contact', v_text, coalesce(p_media_kind, 'none'), p_media_meta,
          p_external_id, 'received', coalesce(p_sent_at, now()))
  on conflict (organization_id, conversation_id, external_id) do nothing
  returning id into v_msg;

  if v_msg is null then
    select m.id into v_msg from public.messages m
     where m.organization_id = v_org and m.conversation_id = v_conv
       and m.external_id = p_external_id;
    return query select v_msg, v_conv, v_contact, true;
    return;
  end if;

  -- Só mensagem nova mexe em "última vez que escreveu": reenvio do provedor não reabre janela.
  update public.contacts ct set last_inbound_at = now()
   where ct.id = v_contact and ct.organization_id = v_org;

  update public.conversations v set
    status = 'open',
    unread_count = v.unread_count + 1,
    last_inbound_at = now(),
    last_message_at = now()
   where v.id = v_conv and v.organization_id = v_org;

  if p_media_meta ->> 'unknown' = 'true' then
    -- Só o aviso e o canal: nunca o texto da mensagem.
    perform app.log_event(v_org, 'channel_unknown_format', 'message', v_msg::text, null,
                          jsonb_build_object('channel_id', p_channel_id));
  end if;

  -- Pedido de guarda da mídia. A clínica é a do canal; o payload leva só a mensagem e o que o worker
  -- precisa para baixar (a URL é revalidada contra o servidor do canal antes de qualquer download).
  if nullif(btrim(p_media_url), '') is not null
     and coalesce(p_media_kind, 'none') in ('image', 'audio', 'video', 'document', 'sticker', 'other') then
    perform app.enqueue_job(
      v_org, 'media_persist', 'media:' || v_msg,
      jsonb_build_object(
        'message_id', v_msg,
        'url', left(btrim(p_media_url), 2000),
        'mime', nullif(left(btrim(coalesce(p_media_mime, '')), 150), ''),
        'filename', nullif(left(btrim(coalesce(p_media_filename, '')), 255), '')),
      'media:' || v_msg);
  end if;

  return query select v_msg, v_conv, v_contact, false;
end;
$$;

revoke all on function public.ingest_inbound_message(uuid, text, text, text, text, text, text,
  jsonb, timestamptz, boolean, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.ingest_inbound_message(uuid, text, text, text, text, text, text,
  jsonb, timestamptz, boolean, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- O worker guardou o arquivo: grava o caminho UMA vez. A clínica vem do job (p_org) e tem de ser a da
-- mensagem; o caminho tem de ser exatamente <clínica>/<conversa>/<mensagem>.<ext>. Devolve falso quando
-- não gravou (já tinha caminho, clínica ou caminho errados): quem chama apaga o objeto que subiu.
-- ---------------------------------------------------------------------------
create function public.message_media_stored(
  p_org uuid,
  p_message uuid,
  p_path text,
  p_mime text,
  p_size bigint,
  p_filename text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_trusted_db_role() then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  update public.messages m set
    media_storage_path = p_path,
    media_mime = left(btrim(p_mime), 150),
    media_size_bytes = p_size,
    media_filename = nullif(left(btrim(coalesce(p_filename, '')), 255), '')
   where m.id = p_message and m.organization_id = p_org
     and m.media_storage_path is null and m.media_expired_at is null
     and p_path ~ ('^' || m.organization_id || '/' || m.conversation_id || '/' || m.id
                   || '\.[a-z0-9]{1,8}$');
  return found;
end;
$$;

revoke all on function public.message_media_stored(uuid, uuid, text, text, bigint, text)
  from public, anon, authenticated, service_role;
grant execute on function public.message_media_stored(uuid, uuid, text, text, bigint, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- O fio da caixa passa a trazer a mídia guardada (a bolha monta o endereço da rota com o id da mensagem;
-- o caminho no Storage só serve para saber que o arquivo já está lá).
-- ---------------------------------------------------------------------------
drop function public.inbox_thread(uuid, uuid, timestamptz, integer);
create function public.inbox_thread(
  p_org uuid,
  p_conversation_id uuid,
  p_before timestamptz default null,
  p_limit integer default 50
)
returns table (
  id uuid, direction text, author_kind text, author_name text, message_text text,
  media_kind text, transcript text, status text, error_code text, created_at timestamptz,
  event_kind text, target_name text, citations jsonb, event_detail jsonb,
  media_storage_path text, media_mime text, media_filename text, media_expired_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not exists (select 1 from public.conversations v
                  where v.id = p_conversation_id and v.organization_id = p_org) then
    raise exception using errcode = '22023', message = 'conversation_not_found';
  end if;
  return query
    select t.* from (
      select m.id, m.direction, m.author_kind,
             coalesce(nullif(btrim(u.preferred_name), ''), u.full_name) as author_name,
             m.message_text, m.media_kind, m.media_meta ->> 'transcript' as transcript,
             m.status, m.error_code, m.created_at, null::text as event_kind,
             null::text as target_name,
             (select nullif(tr.citations, '[]'::jsonb) from app.agent_turn_traces tr
               where tr.id = m.agent_turn_id and tr.organization_id = m.organization_id
                 and tr.conversation_id = m.conversation_id) as citations,
             null::jsonb as event_detail,
             m.media_storage_path, m.media_mime, m.media_filename, m.media_expired_at
        from public.messages m
        left join public.user_profiles u on u.user_id = m.author_user_id
       where m.organization_id = p_org and m.conversation_id = p_conversation_id
         and m.status <> 'draft'
         and (p_before is null or m.created_at < p_before)
      union all
      select e.id, null, null, coalesce(nullif(btrim(a.preferred_name), ''), a.full_name),
             null, null, null, null, null, e.created_at, e.kind,
             coalesce(nullif(btrim(g.preferred_name), ''), g.full_name), null::jsonb,
             case when e.kind = 'ai_veto'
                  then jsonb_build_object('gate', e.gate, 'text', e.blocked_text) end,
             null, null, null, null::timestamptz
        from public.conversation_events e
        left join public.user_profiles a on a.user_id = e.actor_user_id
        left join public.user_profiles g on g.user_id = e.target_user_id
       where e.organization_id = p_org and e.conversation_id = p_conversation_id
         and (p_before is null or e.created_at < p_before)
    ) t
     order by t.created_at desc, t.id desc
     limit least(greatest(coalesce(p_limit, 50), 1), 50);
end;
$$;
revoke all on function public.inbox_thread(uuid, uuid, timestamptz, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.inbox_thread(uuid, uuid, timestamptz, integer) to authenticated;
