// Clínica e pessoa próprias de um teste, criadas por SQL no banco LOCAL (nunca a VPS): quem
// precisa renomear ou sair não mexe nas pessoas do seed, que outros testes usam em paralelo.
import { db } from './db'

export type TempMember = {
  userId: string
  orgId: string
  slug: string
  orgName: string
  email: string
  password: string
  /** 'admin' = perfil protegido; senão o nome de um perfil que já existe na clínica. */
  role: string
  fullName?: string
}

export async function removeTempMember({ userId, orgId }: Pick<TempMember, 'userId' | 'orgId'>) {
  await db('delete from public.organizations where id = $1', [orgId])
  await db('delete from auth.users where id = $1', [userId])
}

export async function createTempMember(m: TempMember) {
  await removeTempMember(m)
  await db(
    `insert into public.organizations (id, name, slug, country, currency, locale, timezone)
     values ($1, $2, $3, 'PT', 'EUR', 'pt-PT', 'Europe/Lisbon')`,
    [m.orgId, m.orgName, m.slug],
  )
  await db('select app.seed_default_roles($1)', [m.orgId])
  await addTempPerson(m)
}

export type TempPerson = Pick<
  TempMember,
  'userId' | 'orgId' | 'email' | 'password' | 'role' | 'fullName'
> & { collaboratorType?: 'administrative' | 'health_professional' }

/** Mais uma pessoa numa clínica temporária (os perfis já têm de estar semeados). */
export async function addTempPerson(m: TempPerson) {
  await db('delete from auth.users where id = $1', [m.userId])
  await db(
    `insert into auth.users (
       instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
       raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token,
       recovery_token, email_change_token_new, email_change, email_change_token_current,
       phone_change, phone_change_token, reauthentication_token)
     values ('00000000-0000-0000-0000-000000000000', $1, 'authenticated', 'authenticated', $2,
       extensions.crypt($3, extensions.gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}'::jsonb,
       jsonb_strip_nulls(jsonb_build_object('full_name', $4::text)),
       now(), now(), '', '', '', '', '', '', '', '')`,
    [m.userId, m.email, m.password, m.fullName ?? null],
  )
  await db(
    `insert into auth.identities (
       id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
     values (gen_random_uuid(), $1::uuid, $1::text, 'email',
       jsonb_build_object('sub', $1::text, 'email', $2::text, 'email_verified', true),
       now(), now(), now())`,
    [m.userId, m.email],
  )
  await db(
    `insert into public.memberships (organization_id, user_id, collaborator_type, status, role_id)
     select $1::uuid, $2::uuid, $4, 'active', r.id
       from public.roles r
      where r.organization_id = $1::uuid
        and case when $3 = 'admin' then r.is_protected else r.name = $3 end`,
    // O "Profissional" semeado só serve a profissional de saúde (o banco recusa o resto).
    [
      m.orgId,
      m.userId,
      m.role,
      m.collaboratorType ?? (m.role === 'Profissional' ? 'health_professional' : 'administrative'),
    ],
  )
}

/**
 * Grava atendimento em data relativa a hoje, que pode cair em dia fechado ou fora do expediente
 * (recusado desde a 1.48): a clínica fica sem horário só durante a gravação.
 */
export async function atAnyHour(orgId: string, write: () => Promise<unknown>) {
  const hours = await db(
    'delete from public.business_hours where organization_id = $1 returning *',
    [orgId],
  )
  await write()
  await db(
    `insert into public.business_hours
     select * from json_populate_recordset(null::public.business_hours, $1::json)`,
    [JSON.stringify(hours)],
  )
}
