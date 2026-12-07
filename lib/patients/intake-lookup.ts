// SÓ SERVIDOR. Consulta do link público (1.12): a função do banco é só de service_role e devolve
// apenas o estado do link e a clínica (nada do paciente).
import 'server-only'
import type { CountryCode } from '@/lib/country'
import { logError } from '@/lib/observability/log-error'
import { readIntakeLink } from '@/lib/supabase/intake-link'
import { hashIntakeToken } from './intake'

export type IntakeLinkState = 'open' | 'link_used' | 'link_expired' | 'link_revoked'

export type IntakeLink = {
  state: IntakeLinkState
  clinic_name: string
  country: CountryCode
  locale: string
  timezone: string
}

/** null = token malformado ou desconhecido. */
export async function lookupIntakeLink(token: string): Promise<IntakeLink | null> {
  const hash = hashIntakeToken(token)
  if (!hash) return null
  const { data, error } = await readIntakeLink(hash)
  if (error) {
    // Só o código: a mensagem poderia repetir o que foi enviado.
    logError(new Error(`intake lookup: ${error.code ?? 'sem código'}`), { route: '/c/[token]' })
    throw new Error('intake_lookup_failed')
  }
  return ((data ?? []) as IntakeLink[])[0] ?? null
}
