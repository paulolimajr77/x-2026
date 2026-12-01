// SÓ SERVIDOR. Clínica ativa da sessão.
//
// Regra de segurança: a clínica ativa NUNCA vem do corpo ou da URL da requisição. Ela vem
// do cookie `active_org` (assinado, preso ao usuário) e é CONFERIDA a cada leitura contra os
// vínculos ATIVOS do usuário, lidos com o cliente da sessão (RLS). Cookie forjado, de outro
// usuário, com assinatura ruim ou de clínica em que o vínculo caiu: vale a primeira clínica
// válida (vínculo mais antigo; empate pelo id) e o cookie é regravado. Sem clínica: null.
import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import { cache } from 'react'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { assertCookieSecret, signActiveOrgCookie, verifyActiveOrgCookie } from './cookie'

export const ACTIVE_ORG_COOKIE = 'active_org'
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 180
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type ActiveOrg = {
  id: string
  name: string
  country: 'BR' | 'PT'
  currency: 'BRL' | 'EUR'
  locale: 'pt-BR' | 'pt-PT'
  timezone: string
}

/** Cliente com a sessão do usuário (nunca service_role: a RLS e o auth.uid() decidem). */
export type ActiveOrgDb = Pick<SupabaseClient, 'auth' | 'from'>

export type ActiveOrgCookieOptions = {
  httpOnly: boolean
  sameSite: 'lax'
  secure: boolean
  path: string
  maxAge: number
}

/** Subconjunto do cookies() do Next (em Server Component, set/delete lançam erro). */
export type ActiveOrgCookieStore = {
  get(name: string): { value: string } | undefined
  set(name: string, value: string, options: ActiveOrgCookieOptions): unknown
  delete(name: string): unknown
}

export type ActiveOrgDeps = {
  db: ActiveOrgDb
  cookies: ActiveOrgCookieStore
  secret: string | undefined
}

function cookieOptions(): ActiveOrgCookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: COOKIE_MAX_AGE_SECONDS,
  }
}

type MembershipRow = {
  organization_id: string
  organizations: ActiveOrg | ActiveOrg[] | null
}

/**
 * Clínicas em que o usuário tem vínculo ATIVO, da mais antiga para a mais nova (empate pelo
 * id da clínica), lidas pela RLS. O filtro por user_id é obrigatório: a RLS de memberships
 * também mostra os vínculos dos colegas de clínica.
 */
export async function listActiveOrgs(db: ActiveOrgDb, userId: string): Promise<ActiveOrg[]> {
  const { data, error } = await db
    .from('memberships')
    .select(
      'organization_id, created_at, organizations!inner(id, name, country, currency, locale, timezone)',
    )
    .eq('user_id', userId)
    .eq('status', 'active')
    .order('created_at', { ascending: true })
    .order('organization_id', { ascending: true })
  if (error) {
    throw new Error(`Clínica ativa: falha ao ler os vínculos: ${error.message}`)
  }
  const rows = (data ?? []) as unknown as MembershipRow[]
  const orgs: ActiveOrg[] = []
  for (const row of rows) {
    const org = Array.isArray(row.organizations) ? row.organizations[0] : row.organizations
    // Defesa extra: só aceita a clínica do próprio vínculo.
    if (!org || org.id !== row.organization_id) continue
    orgs.push({
      id: org.id,
      name: org.name,
      country: org.country,
      currency: org.currency,
      locale: org.locale,
      timezone: org.timezone,
    })
  }
  return orgs
}

async function sessionUserId(db: ActiveOrgDb): Promise<string | null> {
  const { data, error } = await db.auth.getUser()
  if (error || !data.user) return null
  return data.user.id
}

/** Tenta gravar; em Server Component o Next não deixa (a próxima ação ou rota regrava). */
function tryWrite(store: ActiveOrgCookieStore, value: string | null): void {
  try {
    if (value === null) store.delete(ACTIVE_ORG_COOKIE)
    else store.set(ACTIVE_ORG_COOKIE, value, cookieOptions())
  } catch {
    // Só leitura aqui. A conferência acontece a cada leitura, então segue seguro.
  }
}

/** Núcleo de getActiveOrg, com dependências injetáveis (testes unitários). */
export async function loadActiveOrg(deps: ActiveOrgDeps): Promise<ActiveOrg | null> {
  assertCookieSecret(deps.secret)
  const userId = await sessionUserId(deps.db)
  if (!userId) return null

  const orgs = await listActiveOrgs(deps.db, userId)
  const raw = deps.cookies.get(ACTIVE_ORG_COOKIE)?.value
  const wanted = verifyActiveOrgCookie(raw, userId, deps.secret)
  const chosen = orgs.find((o) => o.id === wanted)
  if (chosen) return chosen

  const first = orgs[0] ?? null
  if (first) {
    tryWrite(deps.cookies, signActiveOrgCookie(userId, first.id, deps.secret))
  } else if (raw !== undefined) {
    tryWrite(deps.cookies, null)
  }
  return first
}

/**
 * Núcleo de setActiveOrg. Só aceita clínica em que o usuário é membro ATIVO. Recusa com o
 * mesmo erro ('invalid_org') para clínica alheia, inexistente, id inválido ou sem sessão:
 * não revela se a clínica existe.
 */
export async function applyActiveOrgChoice(deps: ActiveOrgDeps, orgId: string): Promise<ActiveOrg> {
  assertCookieSecret(deps.secret)
  if (typeof orgId !== 'string' || !UUID_RE.test(orgId)) throw new Error('invalid_org')
  const userId = await sessionUserId(deps.db)
  if (!userId) throw new Error('invalid_org')
  const org = (await listActiveOrgs(deps.db, userId)).find((o) => o.id === orgId)
  if (!org) throw new Error('invalid_org')
  deps.cookies.set(
    ACTIVE_ORG_COOKIE,
    signActiveOrgCookie(userId, org.id, deps.secret),
    cookieOptions(),
  )
  return org
}

async function realDeps(): Promise<ActiveOrgDeps> {
  return {
    db: await createSupabaseServerClient(),
    cookies: await cookies(),
    secret: process.env.AUTH_COOKIE_SECRET,
  }
}

/** Clínica ativa da sessão (conferida no banco). Sem sessão ou sem clínica: null. */
export const getActiveOrg = cache(async (): Promise<ActiveOrg | null> => {
  return loadActiveOrg(await realDeps())
})

/** Todas as clínicas ativas do usuário da sessão (para o seletor de clínica). */
export const getUserOrgs = cache(async (): Promise<ActiveOrg[]> => {
  const deps = await realDeps()
  const userId = await sessionUserId(deps.db)
  if (!userId) return []
  return listActiveOrgs(deps.db, userId)
})

/** Usado pela server action setActiveOrg (lib/tenancy/actions.ts). */
export async function chooseActiveOrg(orgId: string): Promise<ActiveOrg> {
  return applyActiveOrgChoice(await realDeps(), orgId)
}
