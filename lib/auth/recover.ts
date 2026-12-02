'use server'
// Esqueci minha senha. A resposta é SEMPRE a mesma, exista ou não a conta (não revela quem tem
// conta). O limite (3 por e-mail por hora) vem do banco; o link é gerado pelo Auth e o e-mail
// sai pelo app. O e-mail nunca é gravado em claro: só o sha256 dele.
import { createHash } from 'node:crypto'
import { getLocale } from 'next-intl/server'
import { logAuthEvent } from '@/lib/auth/events'
import { canonicalOrigin } from '@/lib/auth/origin'
import { sendEmail } from '@/lib/email/send'
import { resetPasswordEmail, type EmailLocale } from '@/lib/email/templates'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

export type RecoverState = { status: 'idle' | 'sent' | 'invalid' }

const EMAIL = /^[^\s@<>,;"']+@[^\s@<>,;"']+\.[^\s@<>,;"']+$/

export async function requestPasswordReset(
  _prev: RecoverState,
  formData: FormData,
): Promise<RecoverState> {
  const raw = formData.get('email')
  const email = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (!email || email.length > 320 || !EMAIL.test(email)) return { status: 'invalid' }

  try {
    const admin = createSupabaseAdminClient()
    const hash = createHash('sha256').update(email).digest('hex')
    const { data: allowed, error: limitError } = await admin.rpc('allow_email_request', {
      p_email_sha256: hash,
      p_kind: 'recovery',
    })
    if (limitError || allowed !== true) return { status: 'sent' }

    await logAuthEvent('password_reset_requested', { email })

    const { data, error } = await admin.auth.admin.generateLink({ type: 'recovery', email })
    const tokenHash = data?.properties?.hashed_token
    if (error || !tokenHash) return { status: 'sent' }

    const url = new URL('/auth/accept', canonicalOrigin())
    url.searchParams.set('token_hash', tokenHash)
    url.searchParams.set('type', 'recovery')
    const locale = (await getLocale()) as EmailLocale
    const result = await sendEmail({
      to: email,
      ...resetPasswordEmail({ locale, actionUrl: url.toString() }),
    })
    if (!result.ok) console.error(`E-mail de redefinição não enviado: ${result.error}`)
  } catch (err) {
    // Nada disto pode mudar a resposta: quem pergunta não descobre se a conta existe.
    console.error(
      err instanceof Error ? err.message.slice(0, 200) : 'falha na redefinição de senha',
    )
  }
  return { status: 'sent' }
}
