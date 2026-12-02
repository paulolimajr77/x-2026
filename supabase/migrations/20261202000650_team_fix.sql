-- Correções de segurança da equipe.
--
--  1. team_add_invited: a vaga é conferida ANTES de procurar a conta (clínica cheia responde igual
--     para qualquer e-mail) e "conta não encontrada" devolve null em vez de erro. Um erro desfaz a
--     transação inteira, inclusive a contagem do limite por hora.
--  2. O aceite vale para UM convite: activate_my_invitation(p_org) substitui a função que ativava
--     todos os convites pendentes da pessoa.

create or replace function public.team_add_invited(
  p_org uuid, p_email text, p_role_id uuid, p_collaborator_type text,
  p_job_title text, p_message text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_title text := nullif(btrim(coalesce(p_job_title, '')), '');
  v_message text := nullif(btrim(coalesce(p_message, '')), '');
  v_problem text;
  v_user uuid;
  v_id uuid;
  v_max integer;
begin
  perform app.team_require(p_org, 'clinic_settings.team_manage');
  if not app.team_rate_ok(p_org::text, 'team_add_org', 30) then
    raise exception using errcode = 'P0L22', message = 'rate_limited';
  end if;
  if p_collaborator_type is null or p_collaborator_type not in ('administrative', 'health_professional') then
    raise exception using errcode = '22023', message = 'invalid_value';
  end if;
  if (v_title is not null and char_length(v_title) > 60)
     or (v_message is not null and char_length(v_message) > 280) then
    raise exception using errcode = '22023', message = 'invalid_value';
  end if;
  v_problem := app.team_role_problem(p_org, p_role_id);
  if v_problem is not null then
    raise exception using errcode = '22023', message = v_problem;
  end if;

  -- Vaga primeiro, com a clínica travada: a resposta não depende de o e-mail ter conta.
  select o.max_users into v_max from public.organizations o where o.id = p_org for no key update;
  if (select count(*) from public.memberships m
       where m.organization_id = p_org and m.status in ('active', 'invited')) >= v_max then
    raise exception using errcode = 'P0L20', message = 'user_limit_reached';
  end if;

  -- O uuid nunca vem do cliente: resolve pelo e-mail, dentro da função.
  select u.id into v_user from auth.users u
   where lower(u.email) = lower(btrim(coalesce(p_email, ''))) and u.deleted_at is null
   order by u.created_at limit 1;
  if v_user is null then
    return null; -- sem erro: a contagem do limite precisa ficar gravada
  end if;

  begin
    insert into public.memberships
      (organization_id, user_id, role_id, collaborator_type, job_title, status,
       invited_at, invited_by, invite_message)
    values
      (p_org, v_user, p_role_id, p_collaborator_type, v_title, 'invited',
       now(), auth.uid(), v_message)
    returning id into v_id;
  exception when unique_violation then
    raise exception using errcode = '23505', message = 'already_member';
  end;
  return v_id;
end;
$$;

drop function public.activate_my_invitations();

-- Quem foi convidado aceita o convite DAQUELA clínica (a do link). Só mexe no vínculo 'invited'
-- do próprio auth.uid().
create function public.activate_my_invitation(p_org uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'not_authenticated';
  end if;
  update public.memberships m
     set status = 'active'
   where m.user_id = auth.uid() and m.organization_id = p_org and m.status = 'invited';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.activate_my_invitation(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.activate_my_invitation(uuid) to authenticated;
