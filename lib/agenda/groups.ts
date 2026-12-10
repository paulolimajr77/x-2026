// Aula em grupo na agenda: junta os atendimentos da mesma turma num cartão só. Módulo puro.
import { cardBadge, type CardBadge } from './badges'
import type { AppointmentStatus } from './slots'
import { clockTime } from './view'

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

/** Quem ocupa vaga: Agendado, Aguardando pagamento e Realizado, a mesma conta de `app.check_room_capacity`. */
export function groupSummary(
  items: readonly { status: AppointmentStatus }[],
  capacity: number | null,
) {
  const enrolled = items.filter(
    (i) => i.status === 'scheduled' || i.status === 'pending_payment' || i.status === 'done',
  ).length
  return { enrolled, capacity, full: capacity !== null && enrolled >= capacity }
}

/** O selo da turma: só quando todos os alunos dão o mesmo selo. */
export function groupBadge(
  items: readonly { status: AppointmentStatus; endsAt: string }[],
  nowIso: string,
): CardBadge {
  const badges = new Set(items.map((i) => cardBadge(i.status, i.endsAt, nowIso)))
  const [only] = badges
  return badges.size === 1 ? only : null
}

/** O que o "Agendar" abre preenchido em "Adicionar à turma". */
export function groupPrefill(item: GroupItem) {
  return {
    serviceId: item.serviceId,
    professionalId: item.professionalId,
    roomId: item.roomId ?? undefined,
    date: item.day,
    time: clockTime(item.startMin),
  }
}

export function joinState(input: {
  used: number | null
  capacity: number | null
  allowedProfessionalIds: readonly string[] | null
  professionalId: string
}): 'ok' | 'professional' | 'unknown' | 'full' {
  const { used, capacity, allowedProfessionalIds, professionalId } = input
  if (allowedProfessionalIds && !allowedProfessionalIds.includes(professionalId))
    return 'professional'
  if (used === null) return 'unknown'
  return capacity !== null && used >= capacity ? 'full' : 'ok'
}

/** O espaço que a entrada ocupa na coluna: a turma inteira conta como um bloco só. */
export function entrySpan<T extends GroupItem & { durationMin: number }>(entry: AgendaEntry<T>) {
  const items = entry.kind === 'group' ? entry.items : [entry.item]
  return {
    id: entry.kind === 'group' ? entry.key : entry.item.id,
    startMin: Math.min(...items.map((i) => i.startMin)),
    endMin: Math.max(...items.map((i) => i.startMin + i.durationMin)),
  }
}
