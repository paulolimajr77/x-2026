// SÓ SERVIDOR. Configuração de envio: o banco primeiro (chave cifrada, gravada pela tela
// /admin/email); senão as variáveis RESEND_API_KEY + EMAIL_FROM do ambiente; senão nulo.
import 'server-only'
import { decryptSecret } from '@/lib/crypto/aes-gcm'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import type { EmailConfig } from './send'

type SendRow = {
  provider: string
  api_key_ciphertext: string | null
  from_email: string | null
  from_name: string | null
  reply_to: string | null
}

/** "Nome <a@b.pt>" ou "a@b.pt" -> partes. */
export function parseFrom(raw: string): { email: string; name: string | null } {
  const m = /^\s*(.*?)\s*<([^<>\s]+)>\s*$/.exec(raw)
  if (m) return { email: m[2], name: m[1].replace(/^"|"$/g, '') || null }
  return { email: raw.trim(), name: null }
}

export async function getEmailConfig(): Promise<EmailConfig | null> {
  const admin = createSupabaseAdminClient()
  const { data, error } = await admin.rpc('email_settings_for_send')
  if (error) {
    console.error('E-mail: falha ao ler a configuração do banco')
  } else {
    const row = (Array.isArray(data) ? data[0] : null) as SendRow | null
    if (row?.api_key_ciphertext && row.from_email) {
      const key = process.env.APP_ENCRYPTION_KEY
      try {
        if (!key) throw new Error('sem chave')
        return {
          apiKey: decryptSecret(row.api_key_ciphertext, key),
          fromEmail: row.from_email,
          fromName: row.from_name,
          replyTo: row.reply_to,
        }
      } catch {
        // Há configuração no banco, mas ela não abre: não cai para o ambiente em silêncio.
        console.error('E-mail: não foi possível abrir a chave cifrada (APP_ENCRYPTION_KEY)')
        return null
      }
    }
  }
  const apiKey = process.env.RESEND_API_KEY
  const from = process.env.EMAIL_FROM
  if (apiKey && from) {
    const parsed = parseFrom(from)
    return { apiKey, fromEmail: parsed.email, fromName: parsed.name, replyTo: null }
  }
  return null
}
