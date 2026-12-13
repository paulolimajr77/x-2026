-- 2.2c: religar um número de WhatsApp desligado. Mantém canal, sessão, proteção, ritmo e conversas.
create function public.reenable_whatsapp_waha(p_org uuid, p_channel_id uuid)
returns table (channel_id uuid, webhook_token text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_max integer;
  v_server uuid;
  v_token text;
begin
  if not (app.has_permission(p_org, 'ai_channels.channels_connect')
          or app.has_permission(p_org, 'automations.whatsapp_connect')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  -- Trava a clínica: duas conexões simultâneas não passam juntas do limite.
  select o.max_channels into v_max from public.organizations o
   where o.id = p_org for no key update;
  if not exists (select 1 from public.channels c
                  where c.id = p_channel_id and c.organization_id = p_org
                    and c.kind = 'whatsapp_waha' and c.status = 'disabled') then
    raise exception using errcode = '22023', message = 'channel_not_found';
  end if;
  if app.whatsapp_channel_count(p_org) >= v_max then
    raise exception using errcode = '22023', message = 'channel_limit_reached';
  end if;

  -- A vaga é contada entre todas as clínicas: as conexões simultâneas se enfileiram.
  perform pg_advisory_xact_lock(hashtextextended('waha_capacity', 0));
  v_server := app.free_waha_server();
  if v_server is null then
    raise exception using errcode = '22023', message = 'no_waha_capacity';
  end if;

  -- 32 bytes em base64url sem "="; no banco só o sha256 (como lib/channels/token.ts).
  v_token := rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
  update public.channels c
     set status = 'connecting',
         disabled_at = null,
         phone_e164 = null,
         starting_since = null,
         health_restarts = 0,
         last_status_at = now(),
         webhook_token_hash = encode(sha256(convert_to(v_token, 'UTF8')), 'hex'),
         config = c.config || jsonb_build_object('server_id', v_server)
   where c.id = p_channel_id and c.organization_id = p_org;
  return query select p_channel_id, v_token;
end;
$$;
revoke all on function public.reenable_whatsapp_waha(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.reenable_whatsapp_waha(uuid, uuid) to authenticated;

-- A 2.2c troca o token ao religar; quem barra a escrita direta são os GRANTs (authenticated sem
-- UPDATE; service_role só em colunas de estado).
drop trigger zz_guard_immutable_keys on public.channels;
create trigger zz_guard_immutable_keys
  before update on public.channels
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'kind', 'created_at', 'created_by');
