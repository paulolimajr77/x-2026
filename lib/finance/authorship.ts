// Quem criou e quem recebeu ou pagou um lançamento (§29b). Módulo puro.
import { TZDate } from '@date-fns/tz'
import type { AuditOrigin } from '@/lib/audit/context'

export type Member = { name: string; active: boolean }
export type AuthorshipSource = 'appointment' | 'sale'

/** A autoria de um lançamento como a tela a recebe. */
export type EntryAuthorship = {
  createdBy: Member | null
  createdOrigin: AuditOrigin | null
  createdAt: string
  paidBy: Member | null
  paidOrigin: AuditOrigin | null
  /** Nulo enquanto pendente. */
  paidAt: string | null
  /** Lançamento que o próprio sistema criou a partir de um atendimento ou de uma venda. */
  source?: AuthorshipSource
}

type Translate = (key: string, values?: Record<string, string>) => string

function author(who: Member | null | undefined, origin: AuditOrigin | null, t: Translate) {
  const name = who ? (who.active ? who.name : t('former', { name: who.name })) : t('unknown')
  switch (origin) {
    case 'ai_agent':
      return t('aiAgent')
    case 'assistant':
      return t('assistant', { name })
    case 'system':
    case 'automation':
      return t('system')
    case 'support':
      return t('support')
    default:
      return name
  }
}

/** "Ana Costa · pela venda · 04/12, 14:32". `at` já vem formatado. */
export function authorshipLine(
  input: {
    who?: Member | null
    origin: AuditOrigin | null
    at: string
    source?: AuthorshipSource
  },
  t: Translate,
): string {
  return [
    author(input.who, input.origin, t),
    input.source ? t(input.source === 'sale' ? 'fromSale' : 'fromAppointment') : null,
    input.at,
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * Dia e hora no fuso da clínica. O meio-dia exato é o que paidAtFor grava para um dia passado
 * (a hora não é conhecida): mostra só o dia.
 */
export function authorshipStamp(iso: string, locale: string, timeZone: string): string {
  const local = new TZDate(new Date(iso).getTime(), timeZone)
  const dayOnly =
    local.getHours() === 12 &&
    local.getMinutes() === 0 &&
    local.getSeconds() === 0 &&
    local.getMilliseconds() === 0
  return new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: '2-digit',
    ...(dayOnly ? {} : { hour: '2-digit', minute: '2-digit' }),
    timeZone,
  }).format(new Date(iso))
}
