-- Seed de DESENVOLVIMENTO LOCAL. Roda só no `supabase db reset` local.
-- NUNCA roda na VPS nem em produção: lá não existe seed, e estes usuários e esta senha
-- não podem existir em ambiente real.
--
-- Senha de todos os usuários de teste: definida UMA vez abaixo (dev_password).
-- É falsa e pública de propósito (mesmo exemplo comentado no .env.example).

-- Todo o seed é UM único bloco `do`: a primeira instrução é a trava de banco vazio.
-- Se ela disparar, o bloco inteiro aborta e nada é gravado, mesmo rodando com
-- `psql -f` sem ON_ERROR_STOP. Não acrescente instruções fora deste bloco.
do $seed$
declare
  dev_password constant text := 'senha-dev-local-123';

  org_br constant uuid := '0b000000-0000-4000-8000-000000000001';
  org_pt constant uuid := '0b000000-0000-4000-8000-000000000002';

  u_admin_br constant uuid := '0a000000-0000-4000-8000-000000000001';
  u_admin_pt constant uuid := '0a000000-0000-4000-8000-000000000002';
  u_prof_pt  constant uuid := '0a000000-0000-4000-8000-000000000003';
  u_multi    constant uuid := '0a000000-0000-4000-8000-000000000004';
  u_platform constant uuid := '0a000000-0000-4000-8000-000000000005';

  u record;
begin
  -- Trava: só roda em banco vazio (o `db reset` local deixa vazio). Banco com usuários
  -- ou clínicas (VPS, produção, base de alguém) recusa e não grava nada.
  if exists (select 1 from auth.users) or exists (select 1 from public.organizations) then
    raise exception 'seed_only_for_empty_local_db';
  end if;

  -- Segredo do contexto de auditoria: valor FALSO e público, só de desenvolvimento local.
  -- Tem de ser igual a AUDIT_CONTEXT_SECRET do .env local (ver .env.example).
  -- Na VPS o valor real é gravado à mão, fora do git (ver migration 20261201000200_audit.sql).
  insert into app.audit_secret (id, secret)
    values (true, 'dev-local-audit-secret-falso-nao-usar-em-producao');

  -- Clínicas
  -- max_users 10: o plano padrão (2) não comporta os três vínculos de teste da clínica PT.
  insert into public.organizations (id, name, slug, country, currency, locale, timezone, max_users) values
    (org_br, 'Clínica Teste BR', 'clinica-teste-br', 'BR', 'BRL', 'pt-BR', 'America/Sao_Paulo', 10),
    (org_pt, 'Clínica Teste PT', 'clinica-teste-pt', 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon', 10);

  -- Usuários (formato aceito pelo GoTrue para login por e-mail e senha:
  -- e-mail confirmado, senha bcrypt, colunas de token como string vazia).
  for u in
    select * from (values
      (u_admin_br, 'admin.br@teste.local'),
      (u_admin_pt, 'admin.pt@teste.local'),
      (u_prof_pt,  'prof.pt@teste.local'),
      (u_multi,    'multi@teste.local'),
      (u_platform, 'plataforma@teste.local')
    ) as t(id, email)
  loop
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
      created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change,
      email_change_token_current, phone_change, phone_change_token, reauthentication_token
    ) values (
      '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
      extensions.crypt(dev_password, extensions.gen_salt('bf')),
      now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
      now(), now(),
      '', '', '', '',
      '', '', '', ''
    );

    insert into auth.identities (
      id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at
    ) values (
      gen_random_uuid(), u.id, u.id::text, 'email',
      jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
      now(), now(), now()
    );
  end loop;

  -- Perfis padrão de cada clínica: Administrador(a) (protegido) e Profissional.
  perform app.seed_default_roles(org_br);
  perform app.seed_default_roles(org_pt);

  -- Vínculos (multi@teste.local é ativo nas duas clínicas, para testar a troca de clínica,
  -- com perfis diferentes: Profissional na BR e Administrador(a) na PT, para testar a
  -- avaliação de permissão por clínica).
  insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
  select v.org, v.usr, v.ctype, 'active',
         (select r.id from public.roles r where r.organization_id = v.org and r.name = v.role_name)
    from (values
      (org_br, u_admin_br, 'administrative',      'Administrador(a)'),
      (org_pt, u_admin_pt, 'administrative',      'Administrador(a)'),
      (org_pt, u_prof_pt,  'health_professional', 'Profissional'),
      (org_br, u_multi,    'health_professional', 'Profissional'),
      (org_pt, u_multi,    'administrative',      'Administrador(a)')
    ) as v(org, usr, ctype, role_name);

  -- Módulos comerciais: a clínica PT (a primeira cliente real) com mensagens automáticas e
  -- chat no site ligados; a BR só com o módulo-base (que vale sem linha).
  insert into public.org_modules (organization_id, module_key, enabled) values
    (org_pt, 'auto_messages', true),
    (org_pt, 'web_chat', true);

  -- Administrador da plataforma (sem clínica): o MFA é cadastrado na tela /admin/mfa.
  insert into public.platform_admins (user_id, reason)
    values (u_platform, 'usuário de teste local (seed)');
end
$seed$;
