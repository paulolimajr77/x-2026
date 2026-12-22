// SÓ SERVIDOR. A conferência comum das rotas de aviso: mesma origem, sessão conferida no servidor e
// a clínica ATIVA da sessão (nunca a do pedido). Resposta sempre sem cache: é dado da pessoa.
import 'server-only'
import { getActiveOrg } from '@/lib/tenancy/active-org'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import type { AppSupabaseClient } from '@/lib/supabase/types'

export const NO_STORE = { 'cache-control': 'no-store, max-age=0' }

export const refuse = (error: string, status: number) =>
  Response.json({ error }, { status, headers: NO_STORE })

export async function guardNoticeRoute(
  request: Request,
): Promise<{ db: AppSupabaseClient; orgId: string } | Response> {
  const site = request.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin') return refuse('forbidden', 403)
  const db = await createSupabaseServerClient()
  const {
    data: { user },
    error,
  } = await db.auth.getUser()
  if (error || !user) return refuse('unauthenticated', 401)
  const org = await getActiveOrg()
  if (!org) return refuse('no_clinic', 404)
  return { db, orgId: org.id }
}
