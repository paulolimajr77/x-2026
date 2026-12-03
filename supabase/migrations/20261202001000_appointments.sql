-- Agenda (tarefa 1.14): os atendimentos da clínica e o que a grade precisa para desenhá-los.
-- Agendar (cobrança) é a 1.15; o painel do atendimento, a 1.16; venda e pacote, a 1.19.
--
--  - Leitura: agenda.view; com alcance "só os meus", só os atendimentos do próprio profissional.
--    Criar, alterar e apagar seguem agenda.create, agenda.edit / agenda.change_status e
--    agenda.delete, com o mesmo alcance.
--  - Situação: mudar (ou criar já diferente de Agendado) exige agenda.change_status no nível
--    'free'. O nível 'via_record' passa pelo prontuário (tarefa 3.4).
--  - Sala: a lotação é trava do banco (um por vez em cada sala, até o fim da transação).
--  - Paciente, serviço e sala são chaves estrangeiras compostas com organization_id.
--  - O fim do atendimento, a autoria e quem mudou a situação são preenchidos pelo banco.

-- ---------------------------------------------------------------------------
-- Atendimentos
-- ---------------------------------------------------------------------------
create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  patient_id uuid not null,
  service_id uuid not null,
  -- Nulo = sem sala.
  room_id uuid,
  -- Sem FK: o histórico sobrevive à saída do usuário. O gatilho confere o vínculo.
  professional_user_id uuid not null,
  starts_at timestamptz not null,
  duration_min integer not null check (duration_min between 5 and 720),
  ends_at timestamptz not null,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'done', 'cancelled', 'no_show')),
  status_reason text check (length(status_reason) <= 200),
  status_changed_at timestamptz,
  status_changed_by uuid,
  charge_kind text not null check (charge_kind in ('single', 'courtesy', 'package', 'plan')),
  -- Centavos, na moeda da clínica. Só o avulso tem valor no atendimento.
  price_cents bigint check (price_cents >= 0),
  -- A venda entra na tarefa 1.19, que troca esta trava pela chave estrangeira composta.
  sale_id uuid constraint appointments_sale_id_pending check (sale_id is null),
  sales_owner_user_id uuid,
  notes text check (length(notes) <= 1000),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id),
  constraint appointments_price_only_single
    check ((charge_kind = 'single') = (price_cents is not null)),
  foreign key (patient_id, organization_id)
    references public.patients (id, organization_id),
  foreign key (service_id, organization_id)
    references public.services (id, organization_id),
  foreign key (room_id, organization_id)
    references public.rooms (id, organization_id)
);

create index appointments_org_starts_idx
  on public.appointments (organization_id, starts_at);
create index appointments_org_professional_starts_idx
  on public.appointments (organization_id, professional_user_id, starts_at);
create index appointments_org_patient_starts_idx
  on public.appointments (organization_id, patient_id, starts_at desc);
create index appointments_org_room_starts_idx
  on public.appointments (organization_id, room_id, starts_at);

comment on table public.appointments is
  'Atendimento da clínica. status: scheduled Agendado, done Realizado, cancelled Desmarcado, no_show Falta.';

-- ---------------------------------------------------------------------------
-- O que o banco preenche: fim, autoria e quem mudou a situação
-- ---------------------------------------------------------------------------
create or replace function app.appointments_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.ends_at := new.starts_at + make_interval(mins => new.duration_min);

  if tg_op = 'INSERT' then
    if auth.uid() is not null then
      new.created_by := auth.uid();
      new.created_at := now();
      new.updated_at := now();
      new.status_changed_at := case when new.status <> 'scheduled' then now() end;
      new.status_changed_by := case when new.status <> 'scheduled' then auth.uid() end;
    end if;
  elsif auth.uid() is not null then
    if new.status is distinct from old.status then
      new.status_changed_at := now();
      new.status_changed_by := auth.uid();
    else
      new.status_changed_at := old.status_changed_at;
      new.status_changed_by := old.status_changed_by;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function app.appointments_before_write() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Quem pode mudar o quê. A RLS diz quais linhas; aqui se separa editar de mudar a situação.
-- Vale também no insert, para a situação não ser contornada criando já pronta.
-- security definer só para reconhecer os papéis confiáveis; as permissões são sempre as de
-- auth.uid() na clínica da linha.
-- ---------------------------------------------------------------------------
create or replace function app.guard_appointment_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_status_changes boolean;
  v_other_changes boolean := false;
  v_old_professional uuid;
  v_level text;
  v_scope text;
  -- Colunas que acompanham a situação ou que o próprio banco calcula.
  v_ignored text[] := array['status', 'status_changed_at', 'status_changed_by', 'updated_at', 'ends_at'];
begin
  if app.is_trusted_db_role() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    v_org := new.organization_id;
    v_status_changes := new.status <> 'scheduled';
    v_old_professional := new.professional_user_id;
  else
    v_org := old.organization_id;
    if new.patient_id is distinct from old.patient_id then
      raise exception using errcode = '23514', message = 'patient_locked';
    end if;
    v_status_changes := new.status is distinct from old.status;
    v_old_professional := old.professional_user_id;
    -- O motivo acompanha a mudança de situação; sozinho, é edição.
    if v_status_changes then
      v_ignored := v_ignored || 'status_reason'::text;
    end if;
    v_other_changes := (to_jsonb(new) - v_ignored) is distinct from (to_jsonb(old) - v_ignored);
  end if;

  if v_status_changes then
    v_level := app.permission_level(v_org, 'agenda.change_status');
    if v_level = 'via_record' then
      raise exception using errcode = '42501', message = 'status_via_record';
    end if;
    v_scope := app.permission_scope(v_org, 'agenda.change_status');
    if v_level is distinct from 'free'
       or (v_scope is distinct from 'team'
           and (v_old_professional is distinct from auth.uid()
                or new.professional_user_id is distinct from auth.uid())) then
      raise exception using errcode = '42501', message = 'forbidden';
    end if;
  end if;

  if v_other_changes then
    v_scope := app.permission_scope(v_org, 'agenda.edit');
    if v_scope is null
       or (v_scope <> 'team'
           and (v_old_professional is distinct from auth.uid()
                or new.professional_user_id is distinct from auth.uid())) then
      raise exception using errcode = '42501', message = 'forbidden';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function app.guard_appointment_update() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- As conferências abaixo leem vínculos, salas e atendimentos, e os erros delas contam o que
-- leram. Por isso só olham alguma coisa para quem pode gravar a linha: no insert, agenda.create;
-- no update, agenda.edit e/ou agenda.change_status conforme o que muda, sempre com alcance que
-- cubra o profissional antigo e o novo. Para os demais o gatilho não lê nada, e quem recusa é a
-- RLS ou a guarda. Papéis confiáveis são sempre conferidos. Chamada só pelos gatilhos.
-- ---------------------------------------------------------------------------
create or replace function app.appointment_write_covered(
  p_op text, p_old public.appointments, p_new public.appointments
)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v_status_changes boolean;
  v_other_changes boolean;
  v_edit boolean;
  v_status boolean;
  v_ignored text[] := array['status', 'status_changed_at', 'status_changed_by', 'updated_at', 'ends_at'];
  v_scope text;
begin
  if app.is_trusted_db_role() then
    return true;
  end if;

  if p_op = 'INSERT' then
    v_scope := app.permission_scope(p_new.organization_id, 'agenda.create');
    return coalesce(
      v_scope = 'team' or (v_scope = 'own' and p_new.professional_user_id = auth.uid()), false);
  end if;

  -- Ninguém muda um atendimento de clínica.
  if p_new.organization_id is distinct from p_old.organization_id then
    return false;
  end if;

  v_scope := app.permission_scope(p_old.organization_id, 'agenda.edit');
  v_edit := coalesce(
    v_scope = 'team'
    or (v_scope = 'own' and p_old.professional_user_id = auth.uid()
        and p_new.professional_user_id = auth.uid()), false);
  v_scope := app.permission_scope(p_old.organization_id, 'agenda.change_status');
  v_status := coalesce(
    v_scope = 'team'
    or (v_scope = 'own' and p_old.professional_user_id = auth.uid()
        and p_new.professional_user_id = auth.uid()), false);

  v_status_changes := p_new.status is distinct from p_old.status;
  if v_status_changes then
    v_ignored := v_ignored || 'status_reason'::text;
  end if;
  v_other_changes := (to_jsonb(p_new) - v_ignored) is distinct from (to_jsonb(p_old) - v_ignored);

  if not v_status_changes and not v_other_changes then
    return v_edit or v_status;
  end if;
  return (not v_status_changes or v_status) and (not v_other_changes or v_edit);
end;
$$;

revoke all on function app.appointment_write_covered(text, public.appointments, public.appointments)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Quem atende é membro ATIVO da clínica e profissional de saúde. Só no insert e na troca de
-- profissional: quem ficou inativo não trava a edição dos atendimentos antigos.
-- security definer: antes de ler os vínculos confere se quem chama pode gravar a linha.
-- ---------------------------------------------------------------------------
create or replace function app.check_appointment_professional()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.professional_user_id is not distinct from old.professional_user_id then
    return new;
  end if;

  if not app.appointment_write_covered(tg_op, old, new) then
    return new;
  end if;

  if not exists (select 1 from public.memberships m
                  where m.organization_id = new.organization_id
                    and m.user_id = new.professional_user_id
                    and m.status = 'active'
                    and m.collaborator_type = 'health_professional') then
    raise exception using errcode = '23514', message = 'invalid_professional';
  end if;

  return new;
end;
$$;

revoke all on function app.check_appointment_professional() from public, anon, authenticated, service_role;

-- Responsável pela venda, quando informado, é da própria clínica. Mesma regra de conferência.
create or replace function app.check_appointment_sales_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.sales_owner_user_id is null
     or (tg_op = 'UPDATE' and new.sales_owner_user_id is not distinct from old.sales_owner_user_id) then
    return new;
  end if;

  if not app.appointment_write_covered(tg_op, old, new) then
    return new;
  end if;

  if not exists (select 1 from public.memberships m
                  where m.organization_id = new.organization_id
                    and m.user_id = new.sales_owner_user_id) then
    raise exception using errcode = '23514', message = 'invalid_sales_owner';
  end if;

  return new;
end;
$$;

revoke all on function app.check_appointment_sales_owner() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Lotação da sala. Agendado e Realizado ocupam; Desmarcado e Falta não. Recusa quando, em algum
-- instante do intervalo novo, os atendimentos simultâneos (menos ele mesmo) já enchem a sala;
-- quem termina quando o outro começa não é simultâneo. Capacidade nula = sem limite.
-- security definer: a contagem precisa ver os atendimentos de todos os profissionais (o alcance
-- "só os meus" não pode esconder a lotação). Antes de ler, confere se quem chama pode gravar.
-- ---------------------------------------------------------------------------
create or replace function app.check_room_capacity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_capacity integer;
  v_taken integer;
begin
  if new.room_id is null or new.status not in ('scheduled', 'done') then
    return new;
  end if;

  -- Nada que mexa na ocupação mudou (ex.: observação, ou de Agendado para Realizado).
  if tg_op = 'UPDATE'
     and old.status in ('scheduled', 'done')
     and new.room_id is not distinct from old.room_id
     and new.starts_at = old.starts_at
     and new.duration_min = old.duration_min then
    return new;
  end if;

  if not app.appointment_write_covered(tg_op, old, new) then
    return new;
  end if;

  -- Um por vez em cada sala, até o fim da transação: quem esperou conta já com o que o outro
  -- gravou.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('appointment_room:' || new.room_id::text, 0));

  select r.capacity into v_capacity
    from public.rooms r
   where r.id = new.room_id and r.organization_id = new.organization_id;
  -- Sem limite, ou sala que não é da clínica (a chave estrangeira recusa).
  if v_capacity is null then
    return new;
  end if;

  -- Pico de atendimentos ao mesmo tempo dentro do intervalo novo. A ocupação só sobe quando um
  -- começa: basta contar no início do novo e em cada início dentro dele.
  with others as (
    select a.starts_at, a.ends_at
      from public.appointments a
     where a.organization_id = new.organization_id
       and a.room_id = new.room_id
       and a.id <> new.id
       and a.status in ('scheduled', 'done')
       and a.starts_at < new.ends_at
       -- Nenhum atendimento dura mais de 720 minutos: limita o trecho do índice.
       and a.starts_at > new.starts_at - interval '720 minutes'
       and a.ends_at > new.starts_at
  ),
  instants as (
    select new.starts_at as at
    union
    select o.starts_at from others o where o.starts_at > new.starts_at
  )
  select max((select count(*) from others o where o.starts_at <= i.at and o.ends_at > i.at))
    into v_taken
    from instants i;

  if v_taken >= v_capacity then
    raise exception using errcode = '23514', message = 'room_full';
  end if;

  return new;
end;
$$;

revoke all on function app.check_room_capacity() from public, anon, authenticated, service_role;

-- Os gatilhos BEFORE rodam em ordem alfabética: primeiro o que o banco preenche, depois a
-- permissão, depois as conferências.
create trigger appointments_before_write
  before insert or update on public.appointments
  for each row execute function app.appointments_before_write();

create trigger appointments_guard_update
  before insert or update on public.appointments
  for each row execute function app.guard_appointment_update();

create trigger appointments_professional
  before insert or update on public.appointments
  for each row execute function app.check_appointment_professional();

create trigger appointments_room_capacity
  before insert or update on public.appointments
  for each row execute function app.check_room_capacity();

create trigger appointments_sales_owner
  before insert or update on public.appointments
  for each row execute function app.check_appointment_sales_owner();

create trigger appointments_touch
  before update on public.appointments
  for each row execute function app.touch_updated_at();

create trigger zz_guard_immutable_keys
  before update on public.appointments
  for each row execute function app.guard_immutable_keys('id', 'organization_id', 'created_at', 'created_by');

select app.enable_audit('public.appointments');

-- ---------------------------------------------------------------------------
-- Privilégios e RLS
-- ---------------------------------------------------------------------------
-- Clínicas de quem chama em que a permissão vale com o alcance pedido. Nas políticas é avaliada
-- uma vez por consulta, e não a cada linha da agenda.
create or replace function app.orgs_with_scope(p_key text, p_scope text)
returns setof uuid
language sql
stable
set search_path = ''
as $$
  select o from app.user_org_ids() as o where app.permission_scope(o, p_key) = p_scope
$$;

revoke all on function app.orgs_with_scope(text, text) from public, anon, authenticated, service_role;
grant execute on function app.orgs_with_scope(text, text) to authenticated, service_role;

revoke all on table public.appointments from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.appointments to authenticated;
grant select on table public.appointments to service_role;

alter table public.appointments enable row level security;

create policy appointments_select_viewer
  on public.appointments for select to authenticated
  using (organization_id in (select app.orgs_with_scope('agenda.view', 'team'))
         or (professional_user_id = (select auth.uid())
             and organization_id in (select app.orgs_with_scope('agenda.view', 'own'))));

create policy appointments_insert_creator
  on public.appointments for insert to authenticated
  with check (organization_id in (select app.orgs_with_scope('agenda.create', 'team'))
              or (professional_user_id = (select auth.uid())
                  and organization_id in (select app.orgs_with_scope('agenda.create', 'own'))));

-- Entra quem edita OU muda a situação; o gatilho separa o que cada um pode mudar.
create policy appointments_update_editor
  on public.appointments for update to authenticated
  using (organization_id in (select app.orgs_with_scope('agenda.edit', 'team'))
         or organization_id in (select app.orgs_with_scope('agenda.change_status', 'team'))
         or (professional_user_id = (select auth.uid())
             and (organization_id in (select app.orgs_with_scope('agenda.edit', 'own'))
                  or organization_id in (select app.orgs_with_scope('agenda.change_status', 'own')))))
  with check (organization_id in (select app.orgs_with_scope('agenda.edit', 'team'))
              or organization_id in (select app.orgs_with_scope('agenda.change_status', 'team'))
              or (professional_user_id = (select auth.uid())
                  and (organization_id in (select app.orgs_with_scope('agenda.edit', 'own'))
                       or organization_id in (select app.orgs_with_scope('agenda.change_status', 'own')))));

create policy appointments_delete_remover
  on public.appointments for delete to authenticated
  using (organization_id in (select app.orgs_with_scope('agenda.delete', 'team'))
         or (professional_user_id = (select auth.uid())
             and organization_id in (select app.orgs_with_scope('agenda.delete', 'own'))));

-- ---------------------------------------------------------------------------
-- Rótulos dos pacientes que aparecem na grade. security definer porque quem vê a agenda nem
-- sempre vê o cadastro: devolve só nome, nome preferido e telefone, e só de quem se pode ver.
--   com patients.view: qualquer paciente da clínica;
--   senão, com agenda.view "toda a equipe": pacientes com atendimento na clínica;
--   com agenda.view "só os meus": pacientes com atendimento DELE.
-- ---------------------------------------------------------------------------
create or replace function public.patient_labels(p_org uuid, p_ids uuid[])
returns table (id uuid, full_name text, preferred_name text, phone_e164 text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_all boolean;
  v_scope text;
begin
  if p_org is null or (p_org in (select app.user_org_ids())) is not true then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  v_all := app.has_permission(p_org, 'patients.view');
  v_scope := app.permission_scope(p_org, 'agenda.view');

  return query
    select p.id, p.full_name, p.preferred_name, p.phone_e164
      from public.patients p
     where p.organization_id = p_org
       and p.id = any (p_ids)
       and (v_all
            or (v_scope is not null
                and exists (select 1 from public.appointments a
                             where a.organization_id = p_org
                               and a.patient_id = p.id
                               and (v_scope = 'team' or a.professional_user_id = auth.uid()))));
end;
$$;

revoke all on function public.patient_labels(uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.patient_labels(uuid, uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- Quantos atendimentos há em cada dia (pontos do mini-calendário e visão do mês). Como o
-- chamador: a RLS decide o que conta. Dia no fuso da clínica; período inclusivo; Desmarcado não
-- conta.
-- ---------------------------------------------------------------------------
create or replace function public.agenda_day_counts(p_org uuid, p_from date, p_to date)
returns table (day date, appointments integer)
language sql
stable
security invoker
set search_path = ''
as $$
  select (a.starts_at at time zone o.timezone)::date, count(*)::integer
    from public.organizations o
    join public.appointments a on a.organization_id = o.id
   where o.id = p_org
     and a.organization_id = p_org
     and a.status <> 'cancelled'
     and a.starts_at >= (p_from::timestamp at time zone o.timezone)
     and a.starts_at < ((p_to + 1)::timestamp at time zone o.timezone)
   group by 1
   order by 1
$$;

revoke all on function public.agenda_day_counts(uuid, date, date) from public, anon, authenticated, service_role;
grant execute on function public.agenda_day_counts(uuid, date, date) to authenticated;
