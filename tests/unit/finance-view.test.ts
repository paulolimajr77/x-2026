import { describe, expect, it } from 'vitest'
import { formatMoney } from '@/lib/money'
import { buildColumn, filterEntries, signedCents, type FinanceEntry } from '@/lib/finance/view'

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
  saleId: null,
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

describe('totais por grupo e "Em dia"', () => {
  const column = buildColumn(list, 'income', '2027-03-10', 'asc')
  it('cada grupo soma os seus lançamentos', () => {
    expect(column.attentionCents).toBe(600)
    expect(column.upcomingCents).toBe(100)
    expect(column.paidCents).toBe(800)
  })
  it('com algo vencido ou vencendo hoje não está em dia; sem isso, está', () => {
    expect(column.upToDate).toBe(false)
    const calm = buildColumn(list, 'income', '2027-02-01', 'asc')
    expect(calm.attention).toEqual([])
    expect(calm.upToDate).toBe(true)
  })
  it('coluna vazia não é "em dia": mostra o texto de vazio', () => {
    expect(buildColumn([], 'income', '2027-03-10', 'asc').upToDate).toBe(false)
  })
})

describe('signedCents', () => {
  it('despesa vai com sinal de menos; receita não muda', () => {
    expect(signedCents('expense', 80000)).toBe(-80000)
    expect(signedCents('income', 80000)).toBe(80000)
  })
  it('despesa de 3333 vai como -3333', () => {
    expect(signedCents('expense', 3333)).toBe(-3333)
  })
  it('zero de despesa é 0 (não -0) e a tela não mostra "-0,00"', () => {
    expect(Object.is(signedCents('expense', 0), 0)).toBe(true)
    expect(signedCents('income', 0)).toBe(0)
    expect(formatMoney(signedCents('expense', 0), 'EUR', 'pt-PT')).toMatch(/^0,00/)
  })
})
