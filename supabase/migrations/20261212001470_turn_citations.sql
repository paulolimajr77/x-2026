-- Tarefa 2.12e (PR B): de onde veio a resposta da IA. O traço do turno guarda as citações (material
-- e trecho que a busca devolveu ao modelo); o fio da caixa as lê pela mensagem (agent_turn_id).
-- Sem coluna nova em messages e sem mexer no Realtime da caixa.

alter table app.agent_turn_traces
  add column citations jsonb not null default '[]'
    check (jsonb_typeof(citations) = 'array' and pg_column_size(citations) < 16000);

-- O worker grava as citações junto com o desfecho. Lista vazia não apaga o que já havia (o turno
-- recomeçado depois de adiado ou interrompido não perde a busca que já fez); lista com itens
-- troca a anterior (nunca soma: repetir o mesmo job não duplica).
drop function public.agent_turn_finish(bigint, text, text, integer, jsonb, jsonb, bigint);
create function public.agent_turn_finish(
  p_job_id bigint, p_status text, p_outcome_code text default null, p_steps integer default 0,
  p_tool_calls jsonb default '[]', p_sends jsonb default '[]', p_cost_micros bigint default null,
  p_citations jsonb default '[]')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job record;
begin
  select * into v_job from app.agent_turn_job(p_job_id);
  update app.agent_turn_traces t set status = p_status, outcome_code = left(p_outcome_code, 60),
    steps = coalesce(p_steps, 0), tool_calls = coalesce(p_tool_calls, '[]'),
    sends = coalesce(p_sends, '[]'), cost_micros = p_cost_micros, finished_at = now(),
    citations = case when coalesce(p_citations, '[]') = '[]' then t.citations else p_citations end
   where t.job_id = p_job_id and t.organization_id = v_job.org;
end;
$$;
revoke all on function public.agent_turn_finish(bigint, text, text, integer, jsonb, jsonb, bigint, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.agent_turn_finish(bigint, text, text, integer, jsonb, jsonb, bigint, jsonb)
  to service_role;

-- O fio passa a trazer as citações da mensagem da IA (nulo quando não houve busca).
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
  event_kind text, target_name text, citations jsonb)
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
                 and tr.conversation_id = m.conversation_id) as citations
        from public.messages m
        left join public.user_profiles u on u.user_id = m.author_user_id
       where m.organization_id = p_org and m.conversation_id = p_conversation_id
         and m.status <> 'draft'
         and (p_before is null or m.created_at < p_before)
      union all
      select e.id, null, null, coalesce(nullif(btrim(a.preferred_name), ''), a.full_name),
             null, null, null, null, null, e.created_at, e.kind,
             coalesce(nullif(btrim(g.preferred_name), ''), g.full_name), null::jsonb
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
