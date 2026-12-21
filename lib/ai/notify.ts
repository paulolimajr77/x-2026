// SÓ SERVIDOR. E-mails de aviso da IA aos administradores da clínica. Nunca derrubam a chamada.
import 'server-only'
import { sendEmail } from '@/lib/email/send'
import {
  aiBudgetEmail,
  aiAutomaticInterlocutorEmail,
  aiFallbackEmail,
  aiNoCreditEmail,
  aiPlatformDryEmail,
  aiReplyCapEmail,
  type EmailLocale,
  type Rendered,
} from '@/lib/email/templates'
import { formatUsdMicros } from '@/lib/money'
import { logError } from '@/lib/observability/log-error'
import type { AppSupabaseClient } from '@/lib/supabase/types'

async function mailAdmins(
  db: AppSupabaseClient,
  orgId: string,
  send: typeof sendEmail,
  render: (locale: EmailLocale, clinicName: string) => Rendered,
) {
  try {
    const { data, error } = await db.rpc('ai_alert_recipients', { p_org: orgId })
    if (error) throw new Error(`ai_alert_recipients falhou: ${error.code}`)
    const results = await Promise.all(
      data.map(({ email, locale, clinic_name }) =>
        send({ to: email, ...render(locale === 'pt-PT' ? 'pt-PT' : 'pt-BR', clinic_name) }),
      ),
    )
    if (results.some((result) => !result.ok)) {
      logError(new Error('aviso de IA não enviado'), { orgId })
    }
  } catch (error) {
    logError(error, { orgId })
  }
}

export function notifyBudget(
  db: AppSupabaseClient,
  orgId: string,
  alert: { percent: 80 | 100; usedMicros: number; allowanceCents: number },
  send = sendEmail,
) {
  return mailAdmins(db, orgId, send, (locale, clinicName) =>
    aiBudgetEmail({
      locale,
      clinicName,
      percent: alert.percent,
      used: formatUsdMicros(alert.usedMicros, locale),
      total: formatUsdMicros(alert.allowanceCents * 10_000, locale),
    }),
  )
}

export function notifyFallback(
  db: AppSupabaseClient,
  orgId: string,
  fall: { name: string | null; reason: string; leftMicros: number },
  send = sendEmail,
) {
  return mailAdmins(db, orgId, send, (locale, clinicName) =>
    aiFallbackEmail({
      locale,
      clinicName,
      name: fall.name,
      reason: fall.reason,
      left: formatUsdMicros(fall.leftMicros, locale),
    }),
  )
}

export function notifyNoCredit(
  db: AppSupabaseClient,
  orgId: string,
  dry: { source: 'included' | 'own'; name: string | null },
  send = sendEmail,
) {
  return mailAdmins(db, orgId, send, (locale, clinicName) =>
    aiNoCreditEmail({ locale, clinicName, ...dry }),
  )
}

/** A IA foi pausada pelo teto de respostas ou por um robô do outro lado (2.13). */
export function notifyVeto(
  db: AppSupabaseClient,
  orgId: string,
  veto: { kind: 'teto_de_respostas' | 'interlocutor_automatico'; minutes: number },
  send = sendEmail,
) {
  const render = veto.kind === 'teto_de_respostas' ? aiReplyCapEmail : aiAutomaticInterlocutorEmail
  return mailAdmins(db, orgId, send, (locale, clinicName) =>
    render({ locale, clinicName, minutes: veto.minutes }),
  )
}

/** A IA incluída sem saldo: quem recarrega é a plataforma, não a clínica. */
export async function notifyPlatformDry(db: AppSupabaseClient, send = sendEmail) {
  try {
    const { data, error } = await db.rpc('ai_dry_recipients')
    if (error) throw new Error(`ai_dry_recipients falhou: ${error.code}`)
    const results = await Promise.all(
      data.map(({ email, locale }) =>
        send({
          to: email,
          ...aiPlatformDryEmail({ locale: locale === 'pt-PT' ? 'pt-PT' : 'pt-BR' }),
        }),
      ),
    )
    if (results.some((result) => !result.ok)) logError(new Error('aviso de IA não enviado'), {})
  } catch (error) {
    logError(error, {})
  }
}
