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

export type AgendaEntry<T> =
  { kind: 'single'; item: T } | { kind: 'group'; key: string; items: T[] }

type GroupEntry<T> = Extract<AgendaEntry<T>, { kind: 'group' }>

/** Entra numa turma quem é de serviço de grupo, tem sala e não está cancelado. */
function inGroup(item: GroupItem, groupServiceIds: ReadonlySet<string>): boolean {
  return groupServiceIds.has(item.serviceId) && item.roomId !== null && item.status !== 'cancelled'
}

function groupKey(item: GroupItem): string {
  return `${item.day}|${item.startMin}|${item.serviceId}|${item.professionalId}|${item.roomId}`
}

export function groupAppointments<T extends GroupItem>(
  items: readonly T[],
  groupServiceIds: ReadonlySet<string>,
): AgendaEntry<T>[] {
  const entries: AgendaEntry<T>[] = []
  const groups = new Map<string, GroupEntry<T>>()

  for (const item of items) {
    if (!inGroup(item, groupServiceIds)) {
      entries.push({ kind: 'single', item })
      continue
    }
    const key = groupKey(item)
    const existing = groups.get(key)
    if (existing) {
      existing.items.push(item)
      continue
    }
    const entry: GroupEntry<T> = { kind: 'group', key, items: [item] }
    groups.set(key, entry)
    entries.push(entry)
  }

  return entries
}
