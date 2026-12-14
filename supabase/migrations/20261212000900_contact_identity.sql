-- Identificação do paciente pelo número (Onda 2, tarefa 2.5): quem é a pessoa que escreve.
--  - self: paciente ativo com o telefone do contato (as duas grafias do nono dígito do BR);
--    dependent: quem tem um "self" como responsável; linked: ligação manual (canal sem telefone).
--  - Telefone de emergência e de cobrança NÃO contam (são de outra pessoa).
--  - Fonte única: app.contact_candidates (a tela e a IA leem dela).
--  - "Só os meus" vale aqui: nome só de paciente que a pessoa pode ver; os demais só contam.

insert into public.permission_catalog (key, area, label_key, depends_on, restricted, has_scope, levels, sort) values
  ('ai_channels.conversations_reply', 'ai_channels', 'permissions.ai_channels.conversations_reply',
   '{ai_channels.conversations_view}', false, false, null, 103);

-- Só tira o 9 quando o resto começa em 6–9: 9 grudado num fixo geraria o fixo de outra pessoa.
-- Espelha lib/channels/address.ts (canonicalPhone / phoneVariants).
create or replace function app.phone_variants(p text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case
    when p ~ '^\+55[1-9][0-9][6-9][0-9]{7}$'
      then array['+55' || substr(p, 4, 2) || '9' || substr(p, 6), p]
    when p ~ '^\+55[1-9][0-9]9[6-9][0-9]{7}$'
      then array[p, '+55' || substr(p, 4, 2) || substr(p, 7)]
    else array[p]
  end
$$;

-- ---------------------------------------------------------------------------
-- Ligação manual contato ↔ paciente
-- ---------------------------------------------------------------------------
create table public.contact_patient_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  contact_id uuid not null,
  patient_id uuid not null,
  -- Sem FK: sobrevive à exclusão do usuário.
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (organization_id, contact_id, patient_id),
  foreign key (contact_id, organization_id)
    references public.contacts (id, organization_id) on delete cascade,
  foreign key (patient_id, organization_id)
    references public.patients (id, organization_id) on delete cascade
);

create index contact_patient_links_patient_idx
  on public.contact_patient_links (patient_id, organization_id);

comment on table public.contact_patient_links is
  'Ligação feita à mão entre um contato de mensagens e um paciente (canal sem telefone).';

create trigger zz_guard_immutable_keys
  before update on public.contact_patient_links
  for each row execute function app.guard_immutable_keys(
    'id', 'organization_id', 'contact_id', 'patient_id', 'created_by', 'created_at');

select app.enable_audit('public.contact_patient_links');

revoke all on table public.contact_patient_links from public, anon, authenticated, service_role;
grant select on table public.contact_patient_links to authenticated, service_role;
alter table public.contact_patient_links enable row level security;

create policy contact_patient_links_select on public.contact_patient_links
  for select to authenticated
  using (organization_id in (select app.orgs_with_permission('ai_channels.conversations_view'))
         and (organization_id in (select app.orgs_with_scope('patients.view', 'team'))
              or (organization_id in (select app.orgs_with_scope('patients.view', 'own'))
                  and app.is_my_patient(organization_id, patient_id))));

-- ---------------------------------------------------------------------------
-- Fonte única dos candidatos. Sem grant para a sessão: só o servidor e funções do dono.
-- ---------------------------------------------------------------------------
create function app.contact_candidates(p_org uuid, p_contact_id uuid)
returns table (patient_id uuid, relation text, first_name text)
language sql
stable
security definer
set search_path = ''
as $$
  with self as (
    select p.id
      from public.contacts ct
      join public.patients p
        on p.organization_id = ct.organization_id
       and p.phone_e164 = any (app.phone_variants(ct.address))
     where ct.id = p_contact_id and ct.organization_id = p_org and ct.address_kind = 'phone'
       and p.archived_at is null and p.status = 'active'
  ), found (id, rank) as (
    select s.id, 1 from self s
    union all
    select p.id, 2 from public.patients p
     where p.organization_id = p_org and p.responsible_patient_id in (select s.id from self s)
    union all
    select l.patient_id, 3 from public.contact_patient_links l
     where l.organization_id = p_org and l.contact_id = p_contact_id
  )
  select p.id, (array['self', 'dependent', 'linked'])[min(f.rank)],
         coalesce(nullif(btrim(p.preferred_name), ''), split_part(btrim(p.full_name), ' ', 1))
    from found f
    join public.patients p on p.id = f.id and p.organization_id = p_org
   where p.archived_at is null and p.status = 'active'
     and (app.is_trusted_db_role() or p_org in (select app.user_org_ids()))
   group by p.id
   order by min(f.rank), 3, p.id
$$;

revoke all on function app.contact_candidates(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function app.contact_candidates(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Tela: {"candidates": [{patient_id, relation, first_name}], "hidden_count": n}
-- ---------------------------------------------------------------------------
create function public.conversation_candidates(p_org uuid, p_conversation_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_contact uuid;
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_view') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  select v.contact_id into v_contact from public.conversations v
   where v.id = p_conversation_id and v.organization_id = p_org;
  if not found then
    raise exception using errcode = '22023', message = 'conversation_not_found';
  end if;

  return (
    select jsonb_build_object(
             'candidates', coalesce(
               jsonb_agg(jsonb_build_object('patient_id', c.patient_id, 'relation', c.relation,
                                            'first_name', c.first_name) order by c.n)
                 filter (where s.visible), '[]'::jsonb),
             'hidden_count', count(*) filter (where not s.visible))
      from app.contact_candidates(p_org, v_contact) with ordinality
             as c(patient_id, relation, first_name, n)
      cross join lateral (select app.patient_in_scope(p_org, c.patient_id) as visible) s);
end;
$$;

revoke all on function public.conversation_candidates(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.conversation_candidates(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- De quem se fala nesta conversa. Nulo limpa. Só entre os candidatos que a pessoa vê.
-- ---------------------------------------------------------------------------
create function public.set_conversation_subject(p_org uuid, p_conversation_id uuid,
                                                p_patient_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact uuid;
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_reply') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  select v.contact_id into v_contact from public.conversations v
   where v.id = p_conversation_id and v.organization_id = p_org
     for update;
  if not found then
    raise exception using errcode = '22023', message = 'conversation_not_found';
  end if;
  if p_patient_id is not null
     and not (app.patient_in_scope(p_org, p_patient_id)
              and exists (select 1 from app.contact_candidates(p_org, v_contact) c
                           where c.patient_id = p_patient_id)) then
    raise exception using errcode = 'P0001', message = 'subject_not_candidate';
  end if;
  update public.conversations v set subject_patient_id = p_patient_id
   where v.id = p_conversation_id and v.organization_id = p_org;
end;
$$;

revoke all on function public.set_conversation_subject(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.set_conversation_subject(uuid, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Ligar e desligar à mão. Exigem responder conversas e editar paciente; só paciente visível.
-- ---------------------------------------------------------------------------
create function public.link_contact_patient(p_org uuid, p_contact_id uuid, p_patient_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_reply')
     or not app.has_permission(p_org, 'patients.edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not exists (select 1 from public.contacts ct
                  where ct.id = p_contact_id and ct.organization_id = p_org) then
    raise exception using errcode = '23503', message = 'contact_not_found';
  end if;
  if not app.patient_in_scope(p_org, p_patient_id)
     or not exists (select 1 from public.patients p
                     where p.id = p_patient_id and p.organization_id = p_org
                       and p.archived_at is null and p.status = 'active') then
    raise exception using errcode = '23503', message = 'patient_not_found';
  end if;
  insert into public.contact_patient_links (organization_id, contact_id, patient_id, created_by)
  values (p_org, p_contact_id, p_patient_id, auth.uid())
  on conflict (organization_id, contact_id, patient_id) do nothing;
end;
$$;

revoke all on function public.link_contact_patient(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.link_contact_patient(uuid, uuid, uuid) to authenticated;

create function public.unlink_contact_patient(p_org uuid, p_contact_id uuid, p_patient_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_org is null or p_org not in (select app.user_org_ids())
     or not app.has_permission(p_org, 'ai_channels.conversations_reply')
     or not app.has_permission(p_org, 'patients.edit') then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  if not app.patient_in_scope(p_org, p_patient_id) then
    raise exception using errcode = '23503', message = 'patient_not_found';
  end if;
  delete from public.contact_patient_links l
   where l.organization_id = p_org and l.contact_id = p_contact_id
     and l.patient_id = p_patient_id;
  -- Quem deixou de ser candidato não continua como "de quem se fala".
  update public.conversations v set subject_patient_id = null
   where v.organization_id = p_org and v.contact_id = p_contact_id
     and v.subject_patient_id = p_patient_id
     and not exists (select 1 from app.contact_candidates(p_org, p_contact_id) c
                      where c.patient_id = p_patient_id);
end;
$$;

revoke all on function public.unlink_contact_patient(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.unlink_contact_patient(uuid, uuid, uuid) to authenticated;
