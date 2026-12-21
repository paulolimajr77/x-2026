-- Tarefa 2.11b-A (PR A): a IA lê os serviços e os preços da clínica, sob consulta.
--  - public.agent_services(job): serviços ativos com duração, avulso, packs ativos, plano mensal e
--    profissionais (com o preço próprio, se a clínica o gravou). Só service_role; a clínica sai da
--    linha do job (app.agent_turn_job), nunca de argumento. Só o que está gravado: nenhum valor calculado.
--  - agent_send_gate_context: o catálogo que prova preço (catalogCents) ganha o avulso e o pack POR
--    PROFISSIONAL; sem isso a trava preco_sem_lastro vetaria o preço que a própria ferramenta leu.
--    Nada mais muda nessa função (cópia de 20261212001490_promise_table.sql).

create function public.agent_services(p_job_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_job record;
begin
  select * into v_job from app.agent_turn_job(p_job_id);
  return coalesce((
    select jsonb_agg(x.j order by x.name, x.id)
      from (
        select s.id, s.name, jsonb_build_object(
          'id', s.id,
          'name', s.name,
          'description', s.description,
          'durationMinutes', s.duration_min,
          'isGroupClass', s.is_group_class,
          'sellsSingle', s.sells_single,
          'singlePriceCents', case when s.sells_single then s.single_price_cents end,
          'packs', coalesce((
            select jsonb_agg(jsonb_build_object('sessions', p.sessions, 'totalCents', p.total_cents)
                             order by p.sessions)
              from public.service_packs p
             where p.organization_id = s.organization_id and p.service_id = s.id and p.active), '[]'),
          'plans', coalesce((
            select jsonb_agg(jsonb_build_object('months', t.months,
                                                'monthlyPriceCents', t.monthly_price_cents)
                             order by t.months)
              from public.service_plan_terms t
             where t.organization_id = s.organization_id and t.service_id = s.id), '[]'),
          -- Quem faz: a lista do serviço; sem lista, todos os profissionais ativos (como a agenda).
          'professionals', coalesce((
            select jsonb_agg(jsonb_build_object(
                     'id', m.user_id,
                     'name', up.full_name,
                     'singlePriceCents', sp.single_price_cents,
                     'packs', coalesce((
                       select jsonb_agg(jsonb_build_object('sessions', pk.sessions,
                                                           'totalCents', pp.total_cents)
                                        order by pk.sessions)
                         from public.service_pack_prices pp
                         join public.service_packs pk
                           on pk.id = pp.pack_id and pk.organization_id = pp.organization_id
                        where pp.organization_id = s.organization_id and pp.user_id = m.user_id
                          and pk.service_id = s.id and pk.active), '[]'))
                   order by up.full_name, m.user_id)
              from public.memberships m
              join public.user_profiles up on up.user_id = m.user_id
              left join public.service_professionals sp
                on sp.organization_id = s.organization_id and sp.service_id = s.id
               and sp.user_id = m.user_id
             where m.organization_id = s.organization_id and m.status = 'active'
               and m.collaborator_type = 'health_professional'
               and (sp.user_id is not null
                    or not exists (select 1 from public.service_professionals q
                                    where q.organization_id = s.organization_id
                                      and q.service_id = s.id))), '[]')) as j
          from public.services s
         where s.organization_id = v_job.org and s.status = 'active'
         order by s.name, s.id
         limit 60) x), '[]'::jsonb);
end;
$$;
revoke all on function public.agent_services(bigint) from public, anon, authenticated, service_role;
grant execute on function public.agent_services(bigint) to service_role;

-- ---------------------------------------------------------------------------
-- agent_send_gate_context: igual à de 20261212001490, com o preço por profissional no catálogo.
-- ---------------------------------------------------------------------------
create or replace function public.agent_send_gate_context(p_job_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_job record;
  v_conv public.conversations;
  v_ct public.contacts;
  v_reason text;
  v_org public.organizations;
begin
  select * into v_job from app.agent_turn_job(p_job_id);
  select * into v_conv from public.conversations c
   where c.id = v_job.conversation and c.organization_id = v_job.org;
  if not found then
    raise exception using errcode = '22023', message = 'conversation_not_found';
  end if;
  select * into v_org from public.organizations o where o.id = v_job.org;
  select * into v_ct from public.contacts c
   where c.id = v_conv.contact_id and c.organization_id = v_job.org;
  v_reason := case
    when v_ct.opt_out_ai_at is not null then 'contato_bloqueado'
    when v_ct.is_internal then 'contato_interno'
    when v_ct.only_human or v_conv.handoff_at is not null or v_conv.ai_paused_indefinitely
         or coalesce(v_conv.ai_paused_until > now(), false)
         or v_conv.assigned_user_id is not null then 'atendimento_com_humano'
  end;
  return jsonb_build_object(
    'stop', jsonb_build_object('optedOut', v_reason is not null, 'reason', v_reason),
    -- A proteção do número (repetição e ritmo) como o envio a lê.
    'protection', (select coalesce(c.config -> 'protection', '{}') from public.channels c
                    where c.id = v_conv.channel_id and c.organization_id = v_job.org),
    'lastInboundAt', (select max(m.created_at) from public.messages m
                       where m.organization_id = v_job.org and m.conversation_id = v_conv.id
                         and m.direction = 'in'),
    -- Respostas da IA nesta conversa, contadas no banco (inclui as bolhas já na fila deste turno).
    'agentReplies', coalesce((
      select jsonb_agg(jsonb_build_object('at', m.created_at) order by m.created_at desc, m.id desc)
        from public.messages m
       where m.organization_id = v_job.org and m.conversation_id = v_conv.id
         and m.author_kind = 'agent' and m.status not in ('draft', 'failed')
         and m.created_at > now() - interval '24 hours'
         and coalesce(m.idempotency_key, '') not like 'afterhours:%'), '[]'),
    -- Quadro do robô do outro lado: as últimas falas dos dois lados.
    'recentMessages', coalesce((
      select jsonb_agg(jsonb_build_object(
               'from', case x.author_kind when 'contact' then 'patient' when 'agent' then 'agent'
                                          when 'user' then 'team' else 'automation' end,
               'text', coalesce(x.message_text, ''), 'at', x.created_at)
             order by x.created_at, x.id)
        from (select m.id, m.author_kind, m.message_text, m.created_at
                from public.messages m
               where m.organization_id = v_job.org and m.conversation_id = v_conv.id
                 and m.status not in ('draft', 'failed')
               order by m.created_at desc, m.id desc limit 20) x), '[]'),
    -- Repetição: as últimas falas da IA no número, em todas as conversas.
    'channelTexts', coalesce((
      select jsonb_agg(x.message_text order by x.created_at desc)
        from (select m.message_text, m.created_at
                from public.messages m
                join public.conversations c
                  on c.id = m.conversation_id and c.organization_id = m.organization_id
               where m.organization_id = v_job.org and c.channel_id = v_conv.channel_id
                 and m.author_kind = 'agent' and m.status not in ('draft', 'failed')
                 and m.message_text is not null
                 and m.created_at > now() - interval '24 hours'
               order by m.created_at desc limit 50) x), '[]'),
    'disclosure', jsonb_build_object(
      'text', (select v.body from app.disclosure_template_pointers p
                 join app.disclosure_template_versions v
                   on v.id = p.version_id and v.organization_id = p.organization_id
                where p.organization_id = v_job.org),
      -- A 1.ª mensagem a este contato. A bolha já na fila deste mesmo turno conta: a apresentação
      -- abre a 1.ª bolha e a 2.ª não a repete. O aviso fora do horário não é apresentação.
      'isFirstOutbound', not exists (
        select 1 from public.messages m
          join public.conversations c
            on c.id = m.conversation_id and c.organization_id = m.organization_id
         where m.organization_id = v_job.org and c.contact_id = v_conv.contact_id
           and m.direction = 'out' and m.status not in ('draft', 'failed')
           and coalesce(m.idempotency_key, '') not like 'afterhours:%')),
    -- Fuso e moeda da clínica: o dia e o preço escritos pela IA são lidos neles.
    'timezone', v_org.timezone,
    'currency', v_org.currency,
    -- A tabela de promessa vigente (desconto máximo, menor preço); nula se a clínica não tem.
    'promise', (select v.limits from app.promise_table_pointers p
                  join app.promise_table_versions v
                    on v.id = p.version_id and v.organization_id = p.organization_id
                 where p.organization_id = v_job.org),
    -- Os preços do cadastro (avulso, packs, plano e escalões): provam o que a IA cita.
    'catalogCents', coalesce((
      select jsonb_agg(distinct x.cents) from (
        select s.single_price_cents::bigint as cents from public.services s
         where s.organization_id = v_job.org and s.status = 'active' and s.sells_single
           and s.single_price_cents is not null
        union all
        select p.total_cents::bigint from public.service_packs p
          join public.services s on s.id = p.service_id and s.organization_id = p.organization_id
         where p.organization_id = v_job.org and s.status = 'active' and p.active
        union all
        select t.monthly_price_cents::bigint from public.service_plan_terms t
          join public.services s on s.id = t.service_id and s.organization_id = t.organization_id
         where t.organization_id = v_job.org and s.status = 'active'
        union all
        select t.unit_price_cents::bigint from public.service_package_tiers t
          join public.services s on s.id = t.service_id and s.organization_id = t.organization_id
         where t.organization_id = v_job.org and s.status = 'active'
        union all
        -- Preço por profissional (2.11b-A): avulso e pack próprios de quem faz o serviço.
        select sp.single_price_cents::bigint from public.service_professionals sp
          join public.services s on s.id = sp.service_id and s.organization_id = sp.organization_id
         where sp.organization_id = v_job.org and s.status = 'active'
           and sp.single_price_cents is not null
        union all
        select pp.total_cents::bigint from public.service_pack_prices pp
          join public.service_packs p on p.id = pp.pack_id and p.organization_id = pp.organization_id
          join public.services s on s.id = p.service_id and s.organization_id = p.organization_id
         where pp.organization_id = v_job.org and s.status = 'active' and p.active) x), '[]'),
    -- A conversa recente com quem escreveu: o valor que só o paciente trouxe não vira condição da clínica.
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
               'direction', x.direction, 'text', x.message_text, 'at', x.created_at,
               'human', x.author_kind = 'user') order by x.created_at, x.id)
        from (select m.id, m.direction, m.message_text, m.created_at, m.author_kind
                from public.messages m
               where m.organization_id = v_job.org and m.conversation_id = v_conv.id
                 and m.status not in ('draft', 'failed') and m.message_text is not null
               order by m.created_at desc, m.id desc limit 100) x), '[]'),
    'contactName', v_ct.display_name);
end;
$$;
revoke all on function public.agent_send_gate_context(bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.agent_send_gate_context(bigint) to service_role;
