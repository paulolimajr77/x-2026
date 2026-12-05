// Aula em grupo na agenda: junta os atendimentos da mesma turma num cartão só. Módulo puro.
import type { AppointmentStatus } from './slots'

export type GroupItem = {
  id: string
  serviceId: string
  professionalId: string
  roomId: string | null
  /** 'AAAA-MM-DD'. */
  day: string
  /** Minutos desde a meia-noite. */
  startMin: number
  status: AppointmentStatus
}

export type AgendaEntry<T> = { kind: 'single'; item: T } | { kind: 'group'; key: string; items: T[] }

export function groupAppointments<T extends GroupItem>(
  _items: readonly T[],
  _groupServiceIds: ReadonlySet<string>,
): AgendaEntry<T>[] {
  throw new Error('not_implemented')
}
