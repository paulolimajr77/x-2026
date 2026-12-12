'use server'
// Envio da página pública /c/<token> (1.12). NÃO há sessão: quem chama pode ser qualquer um.
// O que protege: o token (32 bytes, só o hash vai ao banco), o limite por IP, a validação e a
// função do banco, que tira a clínica e o paciente da linha do link e grava só a lista branca.
import { getTranslations } from 'next-intl/server'
import { headers } from 'next/headers'
import { z } from 'zod'
import { DEFAULT_LOCALE, LOCALES, type AppLocale } from '@/i18n/locale'
import { trustedClientIp } from '@/lib/auth/client-ip'
import { todayIn } from '@/lib/dates'
import { logError } from '@/lib/observability/log-error'
import { noteIntakeAttempt, submitIntakeData } from '@/lib/supabase/intake-link'
import { hashIntakeToken, INTAKE_CONSENT_VERSION } from './intake'
import { parseIntake, type IntakeState } from './intake-data'
import { lookupIntakeLink } from './intake-lookup'

const KNOWN = ['link_used', 'link_expired', 'link_revoked', 'link_invalid', 'invalid_data']
const USER_AGENT_MAX = 512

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
    const clientIp = await trustedClientIp()
    const rate = await noteIntakeAttempt(clientIp ?? 'unknown')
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

    // O texto do aceite é montado aqui, no idioma do link: nada dele vem do formulário.
    const locale: AppLocale = (LOCALES as readonly string[]).includes(link.locale)
      ? (link.locale as AppLocale)
      : DEFAULT_LOCALE
    const t = await getTranslations({ locale, namespace: 'intake' })
    const agent = (await headers()).get('user-agent')
    const sent = await submitIntakeData(hash, parsed.data, {
      text_version: INTAKE_CONSENT_VERSION,
      text_shown: `${t(`consent.${link.country}`, { clinic: link.clinic_name })}\n\n${t('provisional')}`,
      locale,
      ip: clientIp ?? null,
      user_agent: agent ? agent.slice(0, USER_AGENT_MAX) : null,
    })
    if (sent.error) {
      if (sent.error.message === 'consent_required') return refuse('consent')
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
