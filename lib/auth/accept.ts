'use server'
// Passo final do link de e-mail (convite, redefinição de senha). SÓ o clique em "Continuar"
// chega aqui e gasta o token (verifyOtp); abrir a página não gasta. Assim robôs de e-mail
// (pré-visualização, antivírus) que abrem o link não invalidam o convite.
import { redirect } from 'next/navigation'
import { authForwardHeaders } from '@/lib/auth/client-ip'
import { parseAcceptParams } from '@/lib/auth/accept-params'
import { logAuthEvent } from '@/lib/auth/events'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export async function acceptEmailLink(formData: FormData): Promise<void> {
  const parsed = parseAcceptParams(formData.get('token_hash'), formData.get('type'))
  if (!parsed) redirect('/login?error=invite')

  const supabase = await createSupabaseServerClient({ headers: await authForwardHeaders() })
  const { data, error } = await supabase.auth.verifyOtp({
    type: parsed.type,
    token_hash: parsed.tokenHash,
  })
  if (error || !data.user) redirect('/login?error=invite')

  if (parsed.type === 'magiclink') {
    try {
      await logAuthEvent('login', { userId: data.user.id })
    } catch (err) {
      console.error(err instanceof Error ? err.message : 'falha ao registrar login')
      await supabase.auth.signOut()
      redirect('/login?error=invite')
    }
    redirect('/')
  }
  redirect('/auth/set-password')
}
