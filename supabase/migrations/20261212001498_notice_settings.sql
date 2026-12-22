-- Tarefa 2.4n, PR B: opções de aviso da clínica (Definições › Notificações › Da clínica).
--
--  - org_settings.notice_lock_screen ('hidden' de fábrica: o aviso do navegador não mostra nome nem
--    texto; 'name'; 'name_and_text'), notice_channel_color (liga a cor do canal no aviso) e
--    notice_sound_path (som próprio de "Aguarda uma pessoa"; nulo = som do produto).
--  - public.save_notice_settings e public.set_notice_sound: só clinic_settings.hours_edit (a mesma
--    de Definições › Atendimento). O registro de atividades guarda cada gravação (org_settings já
--    é auditada); duas gravações ao mesmo tempo: vale a última, com as duas no registro.
--  - Bucket privado `org-sounds` (1 MB; MP3, OGG, WAV), sem política para authenticated: só o app,
--    com a chave de serviço, grava e lê. O caminho é <clínica>/<uuid>.<ext>, conferido aqui.
--  - public.conversation_notice_facts passa a devolver as opções da clínica (`options`).

alter table public.org_settings
  add column notice_lock_screen text not null default 'hidden'
    constraint org_settings_notice_lock_screen_check
    check (notice_lock_screen in ('hidden', 'name', 'name_and_text')),
  add column notice_channel_color boolean not null default true,
  add column notice_sound_path text
    constraint org_settings_notice_sound_path_check
    check (notice_sound_path is null
           or (notice_sound_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp3|ogg|wav)$'
               and split_part(notice_sound_path, '/', 1) = organization_id::text));

comment on column public.org_settings.notice_lock_screen is
  'O que o aviso do navegador mostra fora do app: nada (hidden), só o nome ou nome e texto. Padrão: nada, porque a conversa pode ter dado de saúde.';

-- ---------------------------------------------------------------------------
-- Bucket privado do som (mesmo molde do `knowledge`: sem o contêiner do Storage a migration avisa).
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is null then
    raise notice 'org-sounds: storage.buckets ainda não existe (suba o contêiner storage e crie o bucket "org-sounds" pelo insert do README.txt: a migration não roda de novo)';
  else
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('org-sounds', 'org-sounds', false, 1048576,
            array['audio/mpeg', 'audio/ogg', 'audio/wav'])
    on conflict (id) do nothing;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Gravação das opções (só a função grava; a tabela não tem GRANT de escrita)
-- ---------------------------------------------------------------------------
create function public.save_notice_settings(
  p_org uuid,
  p_lock_screen text,
  p_channel_color boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'clinic_settings.hours_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if p_lock_screen is null or p_lock_screen not in ('hidden', 'name', 'name_and_text')
     or p_channel_color is null then
    raise exception using errcode = '22023', message = 'invalid_notice_settings';
  end if;

  insert into public.org_settings (organization_id, notice_lock_screen, notice_channel_color)
  values (p_org, p_lock_screen, p_channel_color)
  on conflict (organization_id) do update
    set notice_lock_screen = excluded.notice_lock_screen,
        notice_channel_color = excluded.notice_channel_color;
end;
$$;
revoke all on function public.save_notice_settings(uuid, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.save_notice_settings(uuid, text, boolean) to authenticated;

-- O som próprio: grava o caminho (nulo = volta ao som do produto) e devolve o caminho que valia,
-- para a rota apagar o arquivo antigo. O caminho tem de ser desta clínica (o CHECK confere de novo).
create function public.set_notice_sound(p_org uuid, p_path text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old text;
begin
  if p_org is null
     or (p_org in (select app.user_org_ids())) is not true
     or not app.has_permission(p_org, 'clinic_settings.hours_edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if p_path is not null and split_part(p_path, '/', 1) is distinct from p_org::text then
    raise exception using errcode = '22023', message = 'invalid_sound_path';
  end if;

  -- for update: duas trocas ao mesmo tempo não leem o mesmo som antigo (um arquivo ficaria órfão).
  select s.notice_sound_path into v_old from public.org_settings s where s.organization_id = p_org for update;
  insert into public.org_settings (organization_id, notice_sound_path)
  values (p_org, p_path)
  on conflict (organization_id) do update set notice_sound_path = excluded.notice_sound_path;
  return v_old;
exception when check_violation then
  raise exception using errcode = '22023', message = 'invalid_sound_path';
end;
$$;
revoke all on function public.set_notice_sound(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.set_notice_sound(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Os fatos de um aviso passam a levar as opções da clínica (sem linha em org_settings: o padrão de
-- fábrica). O corpo é o da 001497, mais `options`.
-- ---------------------------------------------------------------------------
create or replace function public.conversation_notice_facts(p_org uuid, p_conversation_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_conv public.conversations;
  v_row record;
  v_event record;
  v_opt record;
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  select * into v_conv from public.conversations c
   where c.id = p_conversation_id and c.organization_id = p_org;
  if not found then
    return null;
  end if;
  select * into v_row from app.inbox_rows(p_org, null, p_conversation_id) r;
  -- Quem passou a conversa para o responsável de agora, e quando.
  select e.actor_user_id, e.created_at into v_event
    from public.conversation_events e
   where e.organization_id = p_org and e.conversation_id = v_conv.id
     and e.kind in ('claimed', 'transferred') and e.target_user_id is not distinct from v_conv.assigned_user_id
   order by e.created_at desc limit 1;

  select s.notice_lock_screen, s.notice_channel_color, s.notice_sound_path into v_opt
    from public.org_settings s where s.organization_id = p_org;

  return jsonb_build_object(
    'me', auth.uid(),
    'snapshot', app.conversation_facts(p_org, v_conv.id),
    'agents', app.turn_agents(p_org, true),
    'channelId', v_conv.channel_id,
    'contact', jsonb_build_object(
      -- só a contagem importa a quem escolhe o agente: o nome não sai daqui.
      'candidates', coalesce((select jsonb_agg(true)
                                from app.contact_candidates(p_org, v_conv.contact_id) k), '[]'),
      'originChannelId', (
        select p.origin_channel_id from app.contact_candidates(p_org, v_conv.contact_id) k
          join public.patients p on p.id = k.patient_id and p.organization_id = p_org
         where p.origin_channel_id is not null
         order by (k.relation = 'self') desc limit 1)),
    'lastAgentId', (select t.agent_id from app.agent_turn_traces t
                     where t.organization_id = p_org and t.conversation_id = v_conv.id
                       and t.agent_id is not null
                     order by t.started_at desc limit 1),
    'meIsAdmin', app.is_clinic_admin(p_org),
    'meIsChannelResponsible', exists (
      select 1 from public.channel_responsibles r
       where r.organization_id = p_org and r.channel_id = v_conv.channel_id
         and r.user_id = auth.uid() and app.can_receive_conversations(p_org, r.user_id)),
    'channelResponsibles', (
      select count(*) from public.channel_responsibles r
       where r.organization_id = p_org and r.channel_id = v_conv.channel_id
         and app.can_receive_conversations(p_org, r.user_id)),
    'shownName', v_row.shown_name,
    'channelName', v_row.channel_name,
    'preview', v_row.preview,
    'previewKind', v_row.preview_kind,
    'assignedBy', v_event.actor_user_id,
    'assignedAt', v_event.created_at,
    'options', jsonb_build_object(
      'lockScreen', coalesce(v_opt.notice_lock_screen, 'hidden'),
      'channelColor', coalesce(v_opt.notice_channel_color, true),
      -- só o identificador do arquivo (muda a cada troca); o caminho não sai do banco
      'soundId', split_part(split_part(v_opt.notice_sound_path, '/', 2), '.', 1)),
    'now', now());
end;
$$;
revoke all on function public.conversation_notice_facts(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.conversation_notice_facts(uuid, uuid) to authenticated;
