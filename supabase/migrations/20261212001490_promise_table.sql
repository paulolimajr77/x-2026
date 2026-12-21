-- Tarefa 2.13 (PR B): travas de conteúdo e de dinheiro antes de enviar.
--  - Tabela de promessa da clínica (porte de promise_table_versions/pointers do Deskcomm): o desconto
--    máximo e o menor preço que a IA pode citar. Versão imutável; o ponteiro vence o último. Padrão de
--    fábrica semeado para toda clínica (existente e nova): desconto máximo 0 %.
--  - agent_send_gate_context: passa a trazer fuso, moeda, a tabela, os preços do cadastro (lastro) e a
--    conversa recente com quem escreveu (a condição que só o paciente trouxe não vale).

-- ---------------------------------------------------------------------------
-- Tabela de promessa
-- ---------------------------------------------------------------------------
create table app.promise_table_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Só os campos conhecidos, em números válidos: desconto 0 a 100 %, preço mínimo em centavos.
  limits jsonb not null check (
    jsonb_typeof(limits) = 'object'
    and (limits - 'maxDiscountPercent' - 'minPriceCents' - 'maxInstallments') = '{}'::jsonb
    and (not limits ? 'maxDiscountPercent'
         or (jsonb_typeof(limits -> 'maxDiscountPercent') = 'number'
             and (limits ->> 'maxDiscountPercent')::numeric between 0 and 100))
    and (not limits ? 'minPriceCents'
         or (jsonb_typeof(limits -> 'minPriceCents') = 'number'
             and (limits ->> 'minPriceCents')::numeric between 0 and 100000000
             and (limits ->> 'minPriceCents')::numeric = trunc((limits ->> 'minPriceCents')::numeric)))
    and (not limits ? 'maxInstallments'
         or (jsonb_typeof(limits -> 'maxInstallments') = 'number'
             and (limits ->> 'maxInstallments')::numeric between 1 and 120))),
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (id, organization_id)
);
create table app.promise_table_pointers (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  version_id uuid not null,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  foreign key (version_id, organization_id)
    references app.promise_table_versions (id, organization_id)
);

-- Versão imutável: troca de limite = versão nova + ponteiro novo.
create function app.promise_version_immutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Exclusão da clínica em cascata passa: a clínica já não existe.
  if tg_op = 'DELETE'
     and not exists (select 1 from public.organizations o where o.id = old.organization_id) then
    return old;
  end if;
  raise exception using errcode = '42501', message = 'promise_version_immutable';
end;
$$;
revoke all on function app.promise_version_immutable() from public, anon, authenticated, service_role;
create trigger zz_promise_version_immutable
  before update or delete on app.promise_table_versions
  for each row execute function app.promise_version_immutable();
create trigger zz_guard_immutable_keys
  before update on app.promise_table_pointers
  for each row execute function app.guard_immutable_keys('organization_id');

revoke all on table app.promise_table_versions, app.promise_table_pointers
  from public, anon, authenticated, service_role;
grant select on table app.promise_table_versions, app.promise_table_pointers to authenticated;
alter table app.promise_table_versions enable row level security;
alter table app.promise_table_pointers enable row level security;
create policy promise_versions_select on app.promise_table_versions
  for select to authenticated
  using (organization_id in (select app.orgs_with_permission('ai_channels.agents_view')));
create policy promise_pointers_select on app.promise_table_pointers
  for select to authenticated
  using (organization_id in (select app.orgs_with_permission('ai_channels.agents_view')));

-- Padrão de fábrica: a IA não cita desconto nenhum (0 %) e não há piso de preço.
create function app.seed_promise_table(p_org uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_version uuid;
begin
  if exists (select 1 from app.promise_table_pointers p where p.organization_id = p_org) then
    return;
  end if;
  insert into app.promise_table_versions (organization_id, limits)
  values (p_org, '{"maxDiscountPercent": 0}'::jsonb) returning id into v_version;
  insert into app.promise_table_pointers (organization_id, version_id) values (p_org, v_version);
end;
$$;
revoke all on function app.seed_promise_table(uuid) from public, anon, authenticated, service_role;

create function app.seed_promise_table_on_org()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform app.seed_promise_table(new.id);
  return new;
end;
$$;
revoke all on function app.seed_promise_table_on_org() from public, anon, authenticated, service_role;
create trigger zz_seed_promise_table after insert on public.organizations
  for each row execute function app.seed_promise_table_on_org();
-- Clínicas que já existem.
select app.seed_promise_table(o.id) from public.organizations o;

-- A tela lê os limites vigentes.
create function public.promise_limits(p_org uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.agents_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  return (select v.limits from app.promise_table_pointers p
            join app.promise_table_versions v
              on v.id = p.version_id and v.organization_id = p.organization_id
           where p.organization_id = p_org);
end;
$$;
revoke all on function public.promise_limits(uuid) from public, anon, authenticated, service_role;
grant execute on function public.promise_limits(uuid) to authenticated;

-- O administrador troca os limites (versão nova; o ponteiro vence o último). Só o portão de
-- publicar o agente: o que a IA pode citar ao paciente é decisão de quem publica.
create function public.set_promise_limits(
  p_org uuid, p_max_discount_percent integer, p_min_price_cents bigint default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limits jsonb;
  v_version uuid;
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not (app.is_clinic_admin(p_org)
             and app.has_permission(p_org, 'ai_channels.agents_publish')) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if p_max_discount_percent is null or p_max_discount_percent not between 0 and 100
     or (p_min_price_cents is not null and p_min_price_cents not between 0 and 100000000) then
    raise exception using errcode = '22023', message = 'invalid_limits';
  end if;
  v_limits := jsonb_build_object('maxDiscountPercent', p_max_discount_percent)
    || case when p_min_price_cents is null then '{}'::jsonb
            else jsonb_build_object('minPriceCents', p_min_price_cents) end;
  -- Limites iguais aos vigentes: não cria versão.
  if v_limits = (select v.limits from app.promise_table_pointers p
                   join app.promise_table_versions v
                     on v.id = p.version_id and v.organization_id = p.organization_id
                  where p.organization_id = p_org) then
    return;
  end if;
  insert into app.promise_table_versions (organization_id, limits, created_by)
  values (p_org, v_limits, auth.uid()) returning id into v_version;
  insert into app.promise_table_pointers (organization_id, version_id, updated_by)
  values (p_org, v_version, auth.uid())
  on conflict (organization_id) do update
    set version_id = excluded.version_id, updated_by = excluded.updated_by, updated_at = now();
end;
$$;
revoke all on function public.set_promise_limits(uuid, integer, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.set_promise_limits(uuid, integer, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- O que as travas leem no instante do envio (agora com a tabela, o cadastro de preços e a conversa)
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
         where t.organization_id = v_job.org and s.status = 'active') x), '[]'),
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
revoke all on function public.agent_send_gate_context(bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.agent_send_gate_context(bigint) to service_role;
