// Contador das falhas de senha (1.32-E), comum ao login e à troca de senha em Meu perfil (1.36-j).
import 'server-only'
import { createHash } from 'node:crypto'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

/**
 * A falha vira linha no registro? Pergunta ao contador do banco (1.32-E): 1ª do e-mail em 15 min e
 * teto global de 200 por hora. Vai só o sha256 do e-mail. Contador fora do ar: registra (lei 3).
 */
export async function failureWorthLogging(email: string): Promise<boolean> {
  try {
    const hash = createHash('sha256').update(email.trim().toLowerCase()).digest('hex')
    const { data, error } = await createSupabaseAdminClient().rpc('auth_failure_note', {
      p_email_sha256: hash,
    })
    if (error) throw new Error(error.message)
    return data !== false
  } catch (err) {
    console.error(err instanceof Error ? err.message : 'falha no contador de login')
    return true
  }
}
