// Selos de situação do cartão e contadores do Mês. Módulo puro: quem decide o horário é o
// instante, nunca o relógio da máquina.
import type { AppointmentStatus } from './slots'

export type CardBadge = 'done' | 'no_show' | 'cancelled' | 'unrecorded' | null

/**
 * O selo de um atendimento: a situação do banco vale por si; Agendado só ganha selo quando o
 * horário já terminou (ficou sem registro). Quem passa a marca `lateCancel` pode receber o selo
 * "Desmarcado fora do prazo" (1.34). Aguardando pagamento (1.35) nunca vira "Sem registro": o selo dela (⏳) a tela
 * decide pela situação, e a espera vence antes.
 */
export function cardBadge(status: AppointmentStatus, endsAtIso: string, nowIso: string): CardBadge
export function cardBadge(
  status: AppointmentStatus,
  endsAtIso: string,
  nowIso: string,
  lateCancel: boolean | undefined,
): CardBadge | 'late_cancelled'
export function cardBadge(
  status: AppointmentStatus,
  endsAtIso: string,
  nowIso: string,
  lateCancel?: boolean,
): CardBadge | 'late_cancelled' {
  if (status === 'done') return 'done'
  if (status === 'no_show') return 'no_show'
  if (status === 'cancelled') return lateCancel ? 'late_cancelled' : 'cancelled'
  if (status === 'pending_payment') return null
  return Date.parse(endsAtIso) <= Date.parse(nowIso) ? 'unrecorded' : null
}

export type MonthCounts = { done: number; noShow: number; cancelled: number; unrecorded: number }

/** O que o dia do Mês conta: Agendado que já terminou entra como sem registro; o futuro não. */
export function monthDayCounts(
  items: readonly { status: AppointmentStatus; endsAt: string; lateCancel?: boolean }[],
  nowIso: string,
): MonthCounts & { lateCancelled?: number; pendingPayment?: number } {
  // lateCancelled ("Desmarcado fora do prazo") e pendingPayment (Aguardando pagamento) só aparecem
  // quando há algum.
  const counts: MonthCounts & { lateCancelled?: number; pendingPayment?: number } = {
    done: 0,
    noShow: 0,
    cancelled: 0,
    unrecorded: 0,
  }
  for (const item of items) {
    const badge = cardBadge(item.status, item.endsAt, nowIso, item.lateCancel)
    if (item.status === 'pending_payment') counts.pendingPayment = (counts.pendingPayment ?? 0) + 1
    else if (badge === 'late_cancelled') counts.lateCancelled = (counts.lateCancelled ?? 0) + 1
    else if (badge === 'done') counts.done += 1
    else if (badge === 'no_show') counts.noShow += 1
    else if (badge === 'cancelled') counts.cancelled += 1
    else if (badge === 'unrecorded') counts.unrecorded += 1
  }
  return counts
}
