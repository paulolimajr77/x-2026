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
      // Conta que já tinha senha e foi convidada para outra clínica: abrir o link de entrada
      // aceita o convite (o vínculo "convidado" do próprio usuário vira ativo).
      const { data: activated, error: activateError } =
        await supabase.rpc('activate_my_invitations')
      if (activateError) throw new Error('falha ao ativar convites')
      if (typeof activated === 'number' && activated > 0) {
        await logAuthEvent('invite_accepted', { userId: data.user.id })
      }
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
