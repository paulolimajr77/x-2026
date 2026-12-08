import { describe, expect, it } from 'vitest'
import {
  financeLineLabel,
  groupFinanceRows,
  type FinanceEntryRow,
} from '@/lib/patients/finance-groups'

const TODAY = '2026-12-08'

function row(overrides: Partial<FinanceEntryRow> = {}): FinanceEntryRow {
  return {
    id: 'e1',
    description: 'Sessão',
    amount: '€ 40,00',
    dueDate: '2026-12-01',
    due: '01/12/2026',
    paidOn: null,
    status: 'pending',
    single: false,
    ...overrides,
  }
}

describe('groupFinanceRows', () => {
  it('lista vazia devolve lista vazia', () => {
    expect(groupFinanceRows([], TODAY)).toEqual([])
  })

  it('devolve sempre Vencidas, A vencer e Pagas, nessa ordem, sem grupo vazio', () => {
    const groups = groupFinanceRows(
      [
        row({ id: 'pago', status: 'paid', dueDate: '2026-11-01', paidOn: '01/11/2026' }),
        row({ id: 'futuro', dueDate: '2026-12-20' }),
        row({ id: 'atrasado', dueDate: '2026-12-02' }),
      ],
      TODAY,
    )
    expect(groups.map((g) => g.key)).toEqual(['overdue', 'upcoming', 'paid'])
    expect(groups.map((g) => g.rows.map((r) => r.id))).toEqual([['atrasado'], ['futuro'], ['pago']])
  })

  it('só mostra os grupos que têm linha', () => {
    const groups = groupFinanceRows([row({ id: 'futuro', dueDate: '2026-12-20' })], TODAY)
    expect(groups.map((g) => g.key)).toEqual(['upcoming'])
  })

  it('no dia do vencimento o lançamento está a vencer, não vencido', () => {
    const groups = groupFinanceRows([row({ dueDate: TODAY })], TODAY)
    expect(groups.map((g) => g.key)).toEqual(['upcoming'])
  })

  it('vence amanhã: a vencer', () => {
    const groups = groupFinanceRows([row({ dueDate: '2026-12-09' })], TODAY)
    expect(groups.map((g) => g.key)).toEqual(['upcoming'])
  })

  it('venceu ontem: vencida', () => {
    const groups = groupFinanceRows([row({ dueDate: '2026-12-07' })], TODAY)
    expect(groups.map((g) => g.key)).toEqual(['overdue'])
  })

  it('pago nunca é vencido, mesmo com o vencimento no passado', () => {
    const groups = groupFinanceRows(
      [row({ status: 'paid', dueDate: '2020-01-01', paidOn: '05/01/2020' })],
      TODAY,
    )
    expect(groups.map((g) => g.key)).toEqual(['paid'])
  })

  it('cancelado não entra em Vencidas, mesmo vencido no passado', () => {
    const groups = groupFinanceRows([row({ status: 'cancelled', dueDate: '2020-01-01' })], TODAY)
    expect(groups.map((g) => g.key)).toEqual(['paid'])
  })

  it('guarda as linhas na ordem recebida e os mesmos objetos', () => {
    const a = row({ id: 'a', dueDate: '2026-12-03' })
    const b = row({ id: 'b', dueDate: '2026-12-04' })
    const groups = groupFinanceRows([a, b], TODAY)
    expect(groups[0].rows).toEqual([a, b])
    expect(groups[0].rows[0]).toBe(a)
  })

  it('data inválida não quebra a lista inteira', () => {
    const groups = groupFinanceRows([row({ dueDate: 'sem data' })], TODAY)
    expect(groups.map((g) => g.key)).toEqual(['upcoming'])
  })
})

describe('financeLineLabel', () => {
  it('vencida mostra quantos dias atrás', () => {
    expect(financeLineLabel(row({ dueDate: '2026-12-01' }), TODAY)).toEqual({
      kind: 'overdue',
      days: 7,
    })
  })

  it('a vencer mostra o vencimento, mesmo vencendo hoje', () => {
    expect(financeLineLabel(row({ dueDate: TODAY }), TODAY)).toEqual({
      kind: 'due',
      date: TODAY,
    })
  })

  it('paga mostra a data de recebimento já formatada', () => {
    expect(
      financeLineLabel(row({ status: 'paid', dueDate: '2026-12-01', paidOn: '03/12/2026' }), TODAY),
    ).toEqual({ kind: 'received', date: '03/12/2026' })
  })

  it('paga sem data de recebimento cai no vencimento', () => {
    expect(
      financeLineLabel(row({ status: 'paid', dueDate: '2026-12-01', paidOn: null }), TODAY),
    ).toEqual({ kind: 'received', date: '2026-12-01' })
  })

  it('cancelada mostra o vencimento, nunca "Vencido há"', () => {
    expect(financeLineLabel(row({ status: 'cancelled', dueDate: '2020-01-01' }), TODAY)).toEqual({
      kind: 'due',
      date: '2020-01-01',
    })
  })

  it('linha sem data válida mostra o texto cru em vez de quebrar', () => {
    expect(financeLineLabel(row({ dueDate: 'sem data' }), TODAY)).toEqual({
      kind: 'due',
      date: 'sem data',
    })
  })
})
