'use server'
// Quem foi convidado escolhe a senha e ativa o PRÓPRIO convite, só o da clínica do link
// (public.activate_my_invitation mexe apenas no vínculo "convidado" do usuário da sessão).
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { parseOrgParam } from '@/lib/auth/accept-params'
import { authForwardHeaders } from '@/lib/auth/client-ip'
import { logAuthEvent } from '@/lib/auth/events'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server'

export type SetPasswordState = { error: 'tooWeak' | 'failed' | null }

export async function setPasswordAndActivate(
  _prev: SetPasswordState,
  formData: FormData,
): Promise<SetPasswordState> {
  const user = await getSessionUser()
  if (!user) redirect('/login')
  const parsed = z.string().min(10).max(1024).safeParse(formData.get('password'))
  if (!parsed.success) return { error: 'tooWeak' }
  const password = parsed.data

  const supabase = await createSupabaseServerClient({ headers: await authForwardHeaders() })
  const { error } = await supabase.auth.updateUser({ password })
  if (error) {
    return { error: error.code === 'weak_password' ? 'tooWeak' : 'failed' }
  }
  // Sem clínica (redefinição de senha comum) nada é aceito.
  const org = parseOrgParam(formData.get('org'))
  let activated: unknown = 0
  if (org) {
    const result = await supabase.rpc('activate_my_invitation', { p_org: org })
    if (result.error) return { error: 'failed' }
    activated = result.data
  }

  try {
    await logAuthEvent('password_changed', { userId: user.id })
    // Primeiro acesso por convite: havia vínculo "convidado" e ele acabou de ser ativado.
    if (typeof activated === 'number' && activated > 0) {
      await logAuthEvent('invite_accepted', { userId: user.id })
    }
    await logAuthEvent('login', { userId: user.id, provider: 'password' })
  } catch (err) {
    console.error(err instanceof Error ? err.message : 'falha ao registrar login')
    await supabase.auth.signOut()
    return { error: 'failed' }
  }
  redirect('/')
}
