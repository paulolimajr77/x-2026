-- Formulário "Nova clínica" (0.10-fix): antes de criar a clínica, o servidor pergunta se o
-- e-mail do primeiro administrador já tem conta. Sem isto a clínica nascia e o convite
-- falhava depois. Só administrador da plataforma com MFA; devolve só verdadeiro ou falso.
create or replace function public.platform_email_has_account(p_email text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_platform_admin();
  return exists (
    select 1
      from auth.users u
     where lower(btrim(u.email)) = lower(btrim(p_email))
       and u.deleted_at is null
  );
end;
$$;

revoke all on function public.platform_email_has_account(text)
  from public, anon, authenticated, service_role;
grant execute on function public.platform_email_has_account(text) to authenticated;
