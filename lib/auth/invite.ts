'use server'
// Quem foi convidado escolhe a senha e ativa o PRÓPRIO convite (public.activate_my_invitations
// só mexe nos vínculos "convidado" do próprio usuário da sessão).
import { redirect } from 'next/navigation'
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
  const password = formData.get('password')
  if (typeof password !== 'string' || password.length < 10 || password.length > 1024) {
    return { error: 'tooWeak' }
  }

  const supabase = await createSupabaseServerClient({ headers: await authForwardHeaders() })
  const { error } = await supabase.auth.updateUser({ password })
  if (error) {
    return { error: error.code === 'weak_password' ? 'tooWeak' : 'failed' }
  }
  const { data: activated, error: activateError } = await supabase.rpc('activate_my_invitations')
  if (activateError) return { error: 'failed' }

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
