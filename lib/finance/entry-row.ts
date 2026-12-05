// A linha de public.finance_entries como o banco a devolve e o lançamento como as telas o usam.
// Módulo puro, compartilhado pela tela de lançamentos e pelo painel do atendimento.
import type { AuditOrigin } from '@/lib/audit/context'
import { authorshipStamp, type Member } from './authorship'
import type { RecurrenceInterval } from './recurrence'
import type { EntryKind, RecurrenceKind } from './schema'
import { todayIn, type EntryStatus } from './status'
import type { FinanceEntry } from './view'

export const ENTRY_COLUMNS =
  'id, kind, description, amount_cents, due_date, category_id, planned_method, status, paid_at, paid_method, patient_id, sale_id, supplier_name, installment_number, installment_count, recurrence_kind, recurrence_interval, notes, updated_at, appointment_id, created_by, created_origin, created_at, paid_by, paid_origin'

export type EntryRow = {
  id: string
  kind: EntryKind
  description: string
  amount_cents: number
  due_date: string
  category_id: string
  planned_method: string | null
  status: EntryStatus
  paid_at: string | null
  paid_method: string | null
  patient_id: string | null
  sale_id: string | null
  supplier_name: string | null
  installment_number: number | null
  installment_count: number | null
  recurrence_kind: RecurrenceKind
  recurrence_interval: RecurrenceInterval | null
  notes: string | null
  updated_at: string
  appointment_id: string | null
  created_by: string | null
  created_origin: AuditOrigin | null
  created_at: string
  paid_by: string | null
  paid_origin: AuditOrigin | null
}

/** Quem aparece na autoria da linha (para pedir os nomes). */
export const authorIds = (row: EntryRow): string[] =>
  [row.created_by, row.paid_by].filter((id) => id !== null)

export function toFinanceEntry(
  r: EntryRow,
  {
    patientName,
    members,
    org,
  }: {
    patientName: string | null
    members: ReadonlyMap<string, Member>
    org: { locale: string; timezone: string }
  },
): FinanceEntry {
  const stamp = (iso: string) => authorshipStamp(iso, org.locale, org.timezone)
  return {
    id: r.id,
    kind: r.kind,
    description: r.description,
    amountCents: r.amount_cents,
    dueDate: r.due_date,
    categoryId: r.category_id,
    plannedMethod: r.planned_method,
    status: r.status,
    paidDay: r.paid_at ? todayIn(org.timezone, new Date(r.paid_at)) : null,
    paidMethod: r.paid_method,
    patientId: r.patient_id,
    saleId: r.sale_id,
    patientName,
    supplierName: r.supplier_name,
    installmentNumber: r.installment_number,
    installmentCount: r.installment_count,
    recurrenceKind: r.recurrence_kind,
    recurrenceInterval: r.recurrence_interval,
    notes: r.notes,
    updatedAt: r.updated_at,
    authorship: {
      createdBy: r.created_by ? (members.get(r.created_by) ?? null) : null,
      createdOrigin: r.created_origin,
      createdAt: stamp(r.created_at),
      paidBy: r.paid_by ? (members.get(r.paid_by) ?? null) : null,
      paidOrigin: r.paid_origin,
      paidAt: r.status === 'paid' && r.paid_at ? stamp(r.paid_at) : null,
      source: r.appointment_id ? 'appointment' : r.sale_id ? 'sale' : undefined,
    },
  }
}
