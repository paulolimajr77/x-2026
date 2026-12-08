'use server'
// Envio da página pública /c/<token> (1.12). NÃO há sessão: quem chama pode ser qualquer um.
// O que protege: o token (32 bytes, só o hash vai ao banco), o limite por IP, a validação e a
// função do banco, que tira a clínica e o paciente da linha do link e grava só a lista branca.
import { z } from 'zod'
import { trustedClientIp } from '@/lib/auth/client-ip'
import { todayIn } from '@/lib/dates'
import { logError } from '@/lib/observability/log-error'
import { noteIntakeAttempt, submitIntakeData } from '@/lib/supabase/intake-link'
import { hashIntakeToken } from './intake'
import { parseIntake, type IntakeState } from './intake-data'
import { lookupIntakeLink } from './intake-lookup'

const KNOWN = ['link_used', 'link_expired', 'link_revoked', 'link_invalid', 'invalid_data']

const refuse = (error: string, fieldErrors: Record<string, string> = {}): IntakeState => ({
  ok: false,
  error,
  fieldErrors,
})

export async function submitIntake(
  token: string,
  _prev: IntakeState,
  formData: FormData,
): Promise<IntakeState> {
  // O formato do token hashIntakeToken confere; os dados, parseIntake (zod).
  const hash = hashIntakeToken(z.string().catch('').parse(token))
  if (!hash) return refuse('link_invalid')
  const consent = z.literal('on').safeParse(formData.get('consent'))

  try {
    // O limite vem antes de olhar o link. Sem IP confiável, todos dividem a mesma conta.
    const ip = (await trustedClientIp()) ?? 'unknown'
    const rate = await noteIntakeAttempt(ip)
    if (rate.error) throw new Error(`limite: ${rate.error.code}`)
    if (rate.data !== true) return refuse('rate_limited')

    const link = await lookupIntakeLink(token)
    if (!link) return refuse('link_invalid')
    if (link.state !== 'open') return refuse(link.state)
    if (!consent.success) return refuse('consent')

    const fields: Record<string, string> = {}
    for (const [name, value] of formData.entries()) {
      if (typeof value === 'string') fields[name] = value
    }
    const parsed = parseIntake(link.country, todayIn(link.timezone), fields)
    if (!parsed.ok) return refuse(parsed.error, parsed.fieldErrors)

    const sent = await submitIntakeData(hash, parsed.data)
    if (sent.error) {
      const known = KNOWN.find((k) => sent.error.message === k)
      if (known) return refuse(known)
      throw new Error(`envio: ${sent.error.code}`)
    }
    return { ok: true, error: null, fieldErrors: {} }
  } catch (error) {
    // Nunca o token nem o que o paciente digitou.
    const what = error instanceof Error ? error.message : 'erro'
    logError(new Error(`intake: ${what}`), { route: '/c/[token]' })
    return refuse('generic')
  }
}
