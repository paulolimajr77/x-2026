// A tela de lançamentos: busca, filtro, ordem e as duas colunas. Módulo puro.
import type { RecurrenceInterval } from './recurrence'
import type { EntryKind, RecurrenceKind } from './schema'
import { entryState, type EntryStatus } from './status'

/** Um lançamento como a tela o usa. Dias civis no fuso da clínica. */
export type FinanceEntry = {
  id: string
  kind: EntryKind
  description: string
  amountCents: number
  dueDate: string
  categoryId: string
  plannedMethod: string | null
  status: EntryStatus
  paidDay: string | null
  paidMethod: string | null
  patientId: string | null
  patientName: string | null
  supplierName: string | null
  installmentNumber: number | null
  installmentCount: number | null
  recurrenceKind: RecurrenceKind
  recurrenceInterval: RecurrenceInterval | null
  notes: string | null
  /** Como o banco devolve, sem conversão: a edição o manda de volta. */
  updatedAt: string
}

/** Vencidos de antes do mês mostrado (public.finance_earlier_overdue). */
export type EarlierOverdue = { count: number; totalCents: number; oldestDue: string }

export type SortOrder = 'asc' | 'desc'

const plain = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Busca no nome do paciente, no fornecedor e na descrição; categoria vazia = todas. */
export function filterEntries(
  entries: readonly FinanceEntry[],
  filters: { query: string; categoryId: string },
): FinanceEntry[] {
  const query = plain(filters.query.trim())
  return entries.filter(
    (e) =>
      (!filters.categoryId || e.categoryId === filters.categoryId) &&
      (!query ||
        [e.patientName, e.supplierName, e.description].some((v) => v && plain(v).includes(query))),
  )
}

export type Column = {
  /** Pendentes vencidos ou que vencem hoje. */
  attention: FinanceEntry[]
  upcoming: FinanceEntry[]
  paid: FinanceEntry[]
  overdueCount: number
  dueTodayCount: number
  openCents: number
  count: number
}

export function buildColumn(
  entries: readonly FinanceEntry[],
  kind: EntryKind,
  today: string,
  order: SortOrder,
): Column {
  const direction = order === 'asc' ? 1 : -1
  const mine = entries
    .filter((e) => e.kind === kind)
    .sort(
      (a, b) =>
        direction * a.dueDate.localeCompare(b.dueDate) ||
        a.description.localeCompare(b.description, 'pt') ||
        a.id.localeCompare(b.id),
    )
  const column: Column = {
    attention: [],
    upcoming: [],
    paid: [],
    overdueCount: 0,
    dueTodayCount: 0,
    openCents: 0,
    count: mine.length,
  }
  for (const e of mine) {
    const state = entryState(e, today)
    if (state === 'paid') {
      column.paid.push(e)
      continue
    }
    column.openCents += e.amountCents
    if (state === 'upcoming') column.upcoming.push(e)
    else {
      column.attention.push(e)
      if (state === 'overdue') column.overdueCount += 1
      else column.dueTodayCount += 1
    }
  }
  return column
}
