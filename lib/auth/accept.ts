'use server'
// Passo final do link de e-mail (convite, redefinição de senha). SÓ o clique em "Continuar"
// chega aqui e gasta o token (verifyOtp); abrir a página não gasta. Assim robôs de e-mail
// (pré-visualização, antivírus) que abrem o link não invalidam o convite.
import { redirect } from 'next/navigation'
import { authForwardHeaders } from '@/lib/auth/client-ip'
import { acceptParamsSchema } from '@/lib/auth/accept-params'
import { logAuthEvent } from '@/lib/auth/events'
import { emailLinkUsable, refusedLinkPath } from '@/lib/auth/signed-link'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export async function acceptEmailLink(formData: FormData): Promise<void> {
  const form = acceptParamsSchema.safeParse({
    tokenHash: formData.get('token_hash'),
    type: formData.get('type'),
    org: formData.get('org'),
  })
  if (!form.success) redirect('/login?error=invite')
  const parsed = form.data
  // Troca de senha vencida ou com prazo adulterado: volta SEM gastar o token (1.32-F).
  if (!emailLinkUsable(parsed.tokenHash, parsed.type, formData.get('exp'), formData.get('sig'))) {
    redirect(refusedLinkPath(parsed.type))
  }

  const supabase = await createSupabaseServerClient({ headers: await authForwardHeaders() })
  const { data, error } = await supabase.auth.verifyOtp({
    type: parsed.type,
    token_hash: parsed.tokenHash,
  })
  if (error || !data.user) redirect('/login?error=invite')

  if (parsed.type === 'magiclink') {
    try {
      // Conta que já tinha senha e foi convidada para outra clínica: abrir o link de entrada
      // aceita SÓ o convite da clínica do link. Link de entrada sem clínica não aceita nada.
      if (parsed.org) {
        const { data: activated, error: activateError } = await supabase.rpc(
          'activate_my_invitation',
          { p_org: parsed.org },
        )
        if (activateError) throw new Error('falha ao ativar o convite')
        if (typeof activated === 'number' && activated > 0) {
          await logAuthEvent('invite_accepted', { userId: data.user.id })
        }
      }
      await logAuthEvent('login', { userId: data.user.id })
    } catch (err) {
      console.error(err instanceof Error ? err.message : 'falha ao registrar login')
      await supabase.auth.signOut()
      redirect('/login?error=invite')
    }
    redirect('/')
  }
  redirect(parsed.org ? `/auth/set-password?org=${parsed.org}` : '/auth/set-password')
}
