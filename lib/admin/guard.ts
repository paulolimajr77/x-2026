// SÓ SERVIDOR. Porta de entrada da área /admin. A decisão é do BANCO (public.platform_admin_status
// e as funções platform_*, que conferem aal2 por dentro); isto só evita mostrar tela que o
// banco recusaria. Quem não é administrador vê 404 (a área "não existe"); quem é, mas ainda não
// fez o MFA, vai para /admin/mfa.
import 'server-only'
import { notFound, redirect } from 'next/navigation'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server'

export type PlatformAdminStatus = 'none' | 'needs_mfa' | 'ok'

export async function platformAdminStatus(): Promise<PlatformAdminStatus> {
  const user = await getSessionUser()
  if (!user) return 'none'
  const db = await createSupabaseServerClient()
  const { data, error } = await db.rpc('platform_admin_status')
  if (error) throw new Error(`Admin: falha em platform_admin_status: ${error.message}`)
  return data === 'ok' || data === 'needs_mfa' ? data : 'none'
}

/** Exige administrador COM MFA. Sem sessão: /login. Não administrador: 404. Sem MFA: /admin/mfa. */
export async function requirePlatformAdmin(): Promise<void> {
  const user = await getSessionUser()
  if (!user) redirect('/login?next=/admin')
  const status = await platformAdminStatus()
  if (status === 'none') notFound()
  if (status === 'needs_mfa') redirect('/admin/mfa')
}
