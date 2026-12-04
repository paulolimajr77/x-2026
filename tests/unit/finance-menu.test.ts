import { describe, expect, it } from 'vitest'
import { entryMenu, type MenuEntry, type MenuPermissions } from '@/lib/finance/menu'

const ALL: MenuPermissions = {
  edit: true,
  delete: true,
  viewPatient: true,
  viewSale: true,
  receipt: true,
}

const TODAY = '2027-03-10'
const P = 'p1'
const S = 's1'

/**
 * Lançamento completo (receita pendente, vencida, com paciente, venda e telefone);
 * cada teste troca só o que interessa.
 */
function entry(overrides: Partial<MenuEntry> = {}): MenuEntry {
  return {
    kind: 'income',
    status: 'pending',
    dueDate: '2027-03-01',
    patientId: P,
    saleId: S,
    hasPhone: true,
    ...overrides,
  }
}

describe('entryMenu: receita pendente', () => {
  it('vencida com paciente, venda e telefone mostra tudo, nesta ordem', () => {
    expect(entryMenu(entry(), ALL, TODAY)).toEqual([
      'markPaid',
      'edit',
      'chargeWhatsApp',
      'viewPatient',
      'viewSale',
      'delete',
    ])
  })

  it('vencendo hoje não entra na cobrança por WhatsApp', () => {
    expect(entryMenu(entry({ dueDate: '2027-03-10' }), ALL, TODAY)).toEqual([
      'markPaid',
      'edit',
      'viewPatient',
      'viewSale',
      'delete',
    ])
  })

  it('sem telefone some a cobrança por WhatsApp', () => {
    expect(entryMenu(entry({ hasPhone: false }), ALL, TODAY)).toEqual([
      'markPaid',
      'edit',
      'viewPatient',
      'viewSale',
      'delete',
    ])
  })

  it('telefone ainda desconhecido mantém a cobrança por WhatsApp', () => {
    expect(entryMenu(entry({ hasPhone: undefined }), ALL, TODAY)).toEqual([
      'markPaid',
      'edit',
      'chargeWhatsApp',
      'viewPatient',
      'viewSale',
      'delete',
    ])
  })

  it('sem paciente e sem venda sobram só as ações da própria linha', () => {
    expect(entryMenu(entry({ patientId: null, saleId: null }), ALL, TODAY)).toEqual([
      'markPaid',
      'edit',
      'delete',
    ])
  })

  it('com venda, mas sem permissão de ver a venda, some o atalho', () => {
    expect(entryMenu(entry(), { ...ALL, viewSale: false }, TODAY)).toEqual([
      'markPaid',
      'edit',
      'chargeWhatsApp',
      'viewPatient',
      'delete',
    ])
  })

  it('sem editar e sem apagar sobram cobrança e atalhos de consulta', () => {
    expect(entryMenu(entry(), { ...ALL, edit: false, delete: false }, TODAY)).toEqual([
      'chargeWhatsApp',
      'viewPatient',
      'viewSale',
    ])
  })
})

describe('entryMenu: despesa pendente', () => {
  it('nunca cobra por WhatsApp e mantém a ordem da linha', () => {
    expect(entryMenu(entry({ kind: 'expense' }), ALL, TODAY)).toEqual([
      'markPaid',
      'edit',
      'delete',
    ])
  })
})

describe('entryMenu: lançamento pago', () => {
  it('receita paga: recibo e reabrir antes das demais ações', () => {
    expect(entryMenu(entry({ status: 'paid' }), ALL, TODAY)).toEqual([
      'receipt',
      'reopen',
      'edit',
      'viewPatient',
      'viewSale',
      'delete',
    ])
  })

  it('receita paga sem paciente nem venda fica sem recibo e sem atalhos de consulta', () => {
    expect(entryMenu(entry({ status: 'paid', patientId: null, saleId: null }), ALL, TODAY)).toEqual(
      ['reopen', 'edit', 'delete'],
    )
  })

  it('despesa paga: só reabrir, editar e apagar', () => {
    expect(entryMenu(entry({ kind: 'expense', status: 'paid' }), ALL, TODAY)).toEqual([
      'reopen',
      'edit',
      'delete',
    ])
  })

  it('sem editar some o reabrir', () => {
    expect(entryMenu(entry({ status: 'paid' }), { ...ALL, edit: false }, TODAY)).toEqual([
      'receipt',
      'viewPatient',
      'viewSale',
      'delete',
    ])
  })

  it('sem ver a venda e sem recibo sobram reabrir, editar e consulta do paciente', () => {
    expect(
      entryMenu(entry({ status: 'paid' }), { ...ALL, viewSale: false, receipt: false }, TODAY),
    ).toEqual(['reopen', 'edit', 'viewPatient', 'delete'])
  })

  it('sem nenhuma permissão o menu fica vazio', () => {
    const NONE: MenuPermissions = {
      edit: false,
      delete: false,
      viewPatient: false,
      viewSale: false,
      receipt: false,
    }
    expect(entryMenu(entry({ status: 'paid' }), NONE, TODAY)).toEqual([])
  })
})

describe('entryMenu: datas inválidas', () => {
  it('recusa vencimento que não existe, pendente ou pago', () => {
    for (const status of ['pending', 'paid'] as const) {
      expect(() => entryMenu(entry({ status, dueDate: '2027-02-30' }), ALL, TODAY)).toThrow(
        'invalid_date',
      )
    }
  })

  it('recusa o dia de hoje vazio, mesmo com o lançamento pago', () => {
    expect(() => entryMenu(entry({ status: 'paid' }), ALL, '')).toThrow('invalid_date')
  })
})
