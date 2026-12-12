// Histórico do pedido de dados (1.38). Módulo puro: canais, situações e o resumo do cabeçalho
// da ficha. A situação de cada pedido vem pronta do banco (patient_intake_history).
import { formatInstant } from '@/lib/dates'

export const INTAKE_CHANNELS = ['whatsapp', 'copy', 'email'] as const
export const INTAKE_STATUSES = ['filled', 'replaced', 'expired', 'open'] as const

export type IntakeChannel = (typeof INTAKE_CHANNELS)[number]
export type IntakeStatus = (typeof INTAKE_STATUSES)[number]

export const isIntakeChannel = (value: unknown): value is IntakeChannel =>
  typeof value === 'string' && (INTAKE_CHANNELS as readonly string[]).includes(value)

/** Aceite do termo no pedido preenchido (null = pedido sem aceite registrado). */
export type IntakeConsentSummary = {
  id: string
  acceptedAt: string
  textVersion: string
  revokedAt: string | null
  revokedByName: string | null
  revokeReason: string | null
}

/** Um pedido, do mais novo para o mais antigo. Datas em ISO (UTC). */
export type IntakeHistoryRow = {
  id: string
  channel: IntakeChannel | null
  status: IntakeStatus
  createdAt: string
  createdByName: string | null
  usedAt: string | null
  expiresAt: string
  consent: IntakeConsentSummary | null
}

export type IntakeSummary = {
  count: number
  key: 'summaryFilled' | 'summaryOpen' | 'summaryNoReply'
  date: string | null
}

/** Resumo do cabeçalho: quantos pedidos e como está o último (só a primeira linha conta). */
export function intakeHistorySummary(
  rows: readonly IntakeHistoryRow[],
  locale: string,
  timeZone: string,
): IntakeSummary | null {
  const last = rows[0]
  if (!last) return null
  const count = rows.length
  if (last.status === 'filled' && last.usedAt) {
    return {
      count,
      key: 'summaryFilled',
      date: formatInstant(last.usedAt, locale, timeZone, 'dayMonth'),
    }
  }
  if (last.status === 'open') {
    return {
      count,
      key: 'summaryOpen',
      date: formatInstant(last.expiresAt, locale, timeZone, 'dayMonth'),
    }
  }
  return { count, key: 'summaryNoReply', date: null }
}
