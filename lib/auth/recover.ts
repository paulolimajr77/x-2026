'use server'
// Esqueci minha senha. A resposta é SEMPRE a mesma, exista ou não a conta, e sai imediatamente:
// limite (3 por e-mail por hora, no banco), link do Auth e envio rodam DEPOIS da resposta
// (after), para o tempo de resposta não revelar quem tem conta. O e-mail nunca é gravado em
// claro: só o sha256 dele. O link vale 1 hora (exp e sig assinados pelo app, lib/auth/signed-link).
import { createHash } from 'node:crypto'
import { getLocale } from 'next-intl/server'
import { after } from 'next/server'
import { z } from 'zod'
import { logAuthEvent } from '@/lib/auth/events'
import { canonicalOrigin } from '@/lib/auth/origin'
import { handleRecoveryRequest, type RecoverState } from '@/lib/auth/recover-core'
import { signedAcceptUrl } from '@/lib/auth/signed-link'
import { sendEmail } from '@/lib/email/send'
import { resetPasswordEmail, type EmailLocale } from '@/lib/email/templates'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

async function processRecovery(email: string, locale: EmailLocale): Promise<void> {
  const admin = createSupabaseAdminClient()
  const hash = createHash('sha256').update(email).digest('hex')
  const { data: allowed, error: limitError } = await admin.rpc('allow_email_request', {
    p_email_sha256: hash,
    p_kind: 'recovery',
  })
  if (limitError || allowed !== true) return

  await logAuthEvent('password_reset_requested', { email })

  const { data, error } = await admin.auth.admin.generateLink({ type: 'recovery', email })
  const tokenHash = data?.properties?.hashed_token
  if (error || !tokenHash) return

  // Vale 1 hora, cobrado pelo app (1.32-F): o servidor de login dá 24 h.
  const url = signedAcceptUrl(canonicalOrigin(), tokenHash, 'recovery')
  const result = await sendEmail({
    to: email,
    ...resetPasswordEmail({ locale, actionUrl: url }),
  })
  if (!result.ok) console.error(`E-mail de redefinição não enviado: ${result.error}`)
}

export async function requestPasswordReset(
  _prev: RecoverState,
  formData: FormData,
): Promise<RecoverState> {
  // O idioma é resolvido antes da resposta (igual nos dois casos), pois o contexto da
  // requisição não é garantido depois dela.
  const locale = (await getLocale()) as EmailLocale
  // O formato do e-mail é conferido em handleRecoveryRequest (a resposta depende só dele).
  return handleRecoveryRequest(
    z.string().catch('').parse(formData.get('email')),
    (task) => after(task),
    (email) => processRecovery(email, locale),
  )
}
