// "Realizado por Ana em 07/12 às 14:30": quem trocou a situação do atendimento (1.26b). O dia e a
// hora são os do fuso da clínica.
import type { useTranslations } from 'next-intl'
import type { AppointmentStatus } from './slots'

export type StatusChange = {
  at: string
  /** Quem clicou; no assistente, quem confirmou. Nulo no agente. */
  byName: string | null
  origin: string | null
}

/** O `t` do namespace `agenda`. */
type Translate = ReturnType<typeof useTranslations<'agenda'>>

export function statusAuthorLine(
  change: StatusChange | null,
  status: AppointmentStatus,
  timezone: string,
  locale: string,
  t: Translate,
): string | null {
  if (!change) return null
  const key =
    change.origin === 'ai_agent'
      ? 'panel.statusByAgent'
      : !change.byName
        ? null
        : change.origin === 'assistant'
          ? 'panel.statusByAssistant'
          : 'panel.statusBy'
  if (!key) return null
  const at = new Date(change.at)
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { timeZone: timezone, ...options }).format(at)
  return t(key, {
    status: t(`status.${status}`),
    name: change.byName ?? '',
    date: part({ day: '2-digit', month: '2-digit' }),
    time: part({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
  })
}
