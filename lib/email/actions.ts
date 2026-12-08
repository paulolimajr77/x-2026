'use server'
// Ações da tela /admin/email. Só administrador da plataforma com MFA; o banco confere de novo
// (platform_set_email_settings). A chave chega em texto puro SÓ nesta ação, é cifrada aqui e
// nunca volta ao navegador (a tela recebe só o final dela).
import { getLocale } from 'next-intl/server'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requirePlatformAdmin } from '@/lib/admin/guard'
import { encryptSecret } from '@/lib/crypto/aes-gcm'
import { createAuditedServerClient, getSessionUser } from '@/lib/supabase/server'
import { sendEmail } from './send'
import { testEmail, type EmailLocale } from './templates'

export type EmailFormState = {
  status: 'idle' | 'saved' | 'tested' | 'error'
  error?:
    | 'invalidKey'
    | 'invalidEmail'
    | 'invalidName'
    | 'notConfigured'
    | 'providerError'
    | 'encryptionKey'
    | 'generic'
}

const str = (fd: FormData, name: string) => {
  const v = fd.get(name)
  return typeof v === 'string' ? v.trim() : ''
}

const DB_ERRORS: Record<string, NonNullable<EmailFormState['error']>> = {
  invalid_email: 'invalidEmail',
  invalid_name: 'invalidName',
  invalid_key: 'invalidKey',
}

export async function saveEmailSettings(
  _prev: EmailFormState,
  fd: FormData,
): Promise<EmailFormState> {
  await requirePlatformAdmin()
  const client = await createAuditedServerClient('support')
  if (!client) return { status: 'error', error: 'generic' }

  // Vazio = mantém a chave gravada. O resto o banco confere (platform_set_email_settings).
  const parsed = z
    .object({
      apiKey: z.union([z.literal(''), z.string().regex(/^[A-Za-z0-9_-]{8,256}$/)]),
      fromEmail: z.string(),
      fromName: z.string(),
      replyTo: z.string(),
    })
    .safeParse({
      apiKey: str(fd, 'apiKey'),
      fromEmail: str(fd, 'fromEmail'),
      fromName: str(fd, 'fromName'),
      replyTo: str(fd, 'replyTo'),
    })
  if (!parsed.success) return { status: 'error', error: 'invalidKey' }
  const { apiKey, fromEmail, fromName, replyTo } = parsed.data
  let ciphertext: string | null = null
  let last4: string | null = null
  if (apiKey) {
    try {
      ciphertext = encryptSecret(apiKey, process.env.APP_ENCRYPTION_KEY ?? '')
    } catch {
      return { status: 'error', error: 'encryptionKey' }
    }
    last4 = apiKey.slice(-4)
  }

  const { error } = await client.rpc('platform_set_email_settings', {
    p_api_key_ciphertext: ciphertext,
    p_api_key_last4: last4,
    p_from_email: fromEmail,
    p_from_name: fromName,
    p_reply_to: replyTo,
  })
  if (error) return { status: 'error', error: DB_ERRORS[error.message] ?? 'generic' }
  revalidatePath('/admin/email')
  return { status: 'saved' }
}

/** Envia uma mensagem de teste para o e-mail do PRÓPRIO administrador (sem campo de destino). */
export async function sendTestEmail(): Promise<EmailFormState> {
  await requirePlatformAdmin()
  const user = await getSessionUser()
  if (!user?.email) return { status: 'error', error: 'generic' }
  const locale = (await getLocale()) as EmailLocale
  const result = await sendEmail({ to: user.email, ...testEmail({ locale }) })
  if (result.ok) return { status: 'tested' }
  return {
    status: 'error',
    error: result.error === 'not_configured' ? 'notConfigured' : 'providerError',
  }
}
