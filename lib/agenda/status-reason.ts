// Motivo de falta e desmarcação (1.27). Módulo puro: serve às ações, às telas e aos testes. A
// exigência é do banco; aqui só se filtra, limpa e escreve.
import type { useTranslations } from 'next-intl'
import type { AppointmentStatus } from './slots'

export const NOTE_MAX = 200
export const REASON_LABEL_MAX = 60

export type StatusReason = {
  id: string
  label: string
  appliesNoShow: boolean
  appliesCancelled: boolean
  active: boolean
  sort: number
}

export type ReasonStatus = 'no_show' | 'cancelled'

export const needsReason = (status: string): status is ReasonStatus =>
  status === 'no_show' || status === 'cancelled'

/** Os motivos que a pessoa pode escolher para a situação, na ordem da clínica. */
export function reasonsFor(list: StatusReason[], status: ReasonStatus): StatusReason[] {
  return list
    .filter((r) => r.active && (status === 'no_show' ? r.appliesNoShow : r.appliesCancelled))
    .sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label))
}

/** Observação aparada; só espaços = nula. `undefined` = grande demais. */
export function cleanNote(raw: string): string | null | undefined {
  // O formulário envia a quebra de linha como CR+LF: conta como um caractere, como na tela.
  const note = raw.replace(/\r\n/g, '\n').trim()
  if (note.length > NOTE_MAX) return undefined
  return note || null
}

/** O `t` do namespace `agenda`. */
type Translate = ReturnType<typeof useTranslations<'agenda'>>

/** "Falta · Esqueceu"; falta antiga, "Falta · Sem motivo registrado". Nulo nas outras situações. */
export function reasonLine(
  status: AppointmentStatus,
  label: string | null,
  t: Translate,
): string | null {
  if (!needsReason(status)) return null
  return `${t(`status.${status}`)} · ${label ?? t('reason.none')}`
}

export type ReasonInput = { label: string; appliesNoShow: boolean; appliesCancelled: boolean }

export function parseReason(
  input: ReasonInput,
): { ok: true; value: ReasonInput } | { ok: false; error: 'invalidLabel' | 'noSituation' } {
  const label = String(input.label ?? '').trim()
  if (!label || label.length > REASON_LABEL_MAX) return { ok: false, error: 'invalidLabel' }
  const appliesNoShow = input.appliesNoShow === true
  const appliesCancelled = input.appliesCancelled === true
  if (!appliesNoShow && !appliesCancelled) return { ok: false, error: 'noSituation' }
  return { ok: true, value: { label, appliesNoShow, appliesCancelled } }
}

/** A lista com o item um lugar acima ou abaixo. */
export function reorder(ids: string[], id: string, direction: 'up' | 'down'): string[] {
  const from = ids.indexOf(id)
  const to = from + (direction === 'up' ? -1 : 1)
  if (from < 0 || to < 0 || to >= ids.length) return ids
  const next = [...ids]
  ;[next[from], next[to]] = [next[to], next[from]]
  return next
}
