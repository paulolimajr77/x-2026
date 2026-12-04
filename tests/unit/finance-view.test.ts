import { describe, expect, it } from 'vitest'
import { buildColumn, filterEntries, type FinanceEntry } from '@/lib/finance/view'

const entry = (id: string, over: Partial<FinanceEntry> = {}): FinanceEntry => ({
  id,
  kind: 'income',
  description: `Lançamento ${id}`,
  amountCents: 1000,
  dueDate: '2027-03-10',
  categoryId: 'a',
  plannedMethod: null,
  status: 'pending',
  paidDay: null,
  paidMethod: null,
  patientId: null,
  patientName: null,
  supplierName: null,
  installmentNumber: null,
  installmentCount: null,
  recurrenceKind: 'single',
  recurrenceInterval: null,
  notes: null,
  updatedAt: '2027-03-01T10:00:00.000001+00:00',
  ...over,
})

const list = [
  entry('1', { dueDate: '2027-03-20', amountCents: 100 }),
  entry('2', { dueDate: '2027-03-10', amountCents: 200 }),
  entry('3', { dueDate: '2027-03-01', amountCents: 400, patientName: 'João Álvares' }),
  entry('4', { dueDate: '2027-03-05', status: 'paid', amountCents: 800, categoryId: 'b' }),
  entry('5', { kind: 'expense', supplierName: 'Senhorio', description: 'Renda' }),
]
const ids = (items: FinanceEntry[]) => items.map((e) => e.id)

describe('filterEntries', () => {
  it('busca por paciente, fornecedor ou descrição, sem ligar para acento e maiúscula', () => {
    expect(ids(filterEntries(list, { query: 'joao alv', categoryId: '' }))).toEqual(['3'])
    expect(ids(filterEntries(list, { query: 'SENHOR', categoryId: '' }))).toEqual(['5'])
    expect(ids(filterEntries(list, { query: 'renda', categoryId: '' }))).toEqual(['5'])
    expect(ids(filterEntries(list, { query: '  ', categoryId: '' }))).toHaveLength(5)
  })
  it('filtra por categoria', () => {
    expect(ids(filterEntries(list, { query: '', categoryId: 'b' }))).toEqual(['4'])
  })
})

describe('buildColumn', () => {
  const column = buildColumn(list, 'income', '2027-03-10', 'asc')
  it('só o tipo pedido; atenção (vencidos e de hoje), a vencer e pagos', () => {
    expect(ids(column.attention)).toEqual(['3', '2'])
    expect(column.dueTodayCount).toBe(1)
    expect(column.overdueCount).toBe(1)
    expect(ids(column.upcoming)).toEqual(['1'])
    expect(ids(column.paid)).toEqual(['4'])
    expect(column.count).toBe(4)
  })
  it('em aberto soma só o pendente', () => {
    expect(column.openCents).toBe(700)
  })
  it('a ordem pelo vencimento inverte', () => {
    const desc = buildColumn(list, 'income', '2027-03-10', 'desc')
    expect(ids(desc.attention)).toEqual(['2', '3'])
  })
})
