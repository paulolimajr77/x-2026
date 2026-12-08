import { describe, expect, it } from 'vitest'
import { entryChanges, newEntryRows, readEntryForm, type EntryInput } from '@/lib/finance/schema'

const CATEGORY = 'c0000000-0000-4000-8000-00000000000c'
const PATIENT = 'f0000000-0000-4000-8000-00000000000f'
const GROUP = '90000000-0000-4000-8000-000000000009'
const TODAY = '2027-03-10'
const NOW = new Date('2027-03-10T15:00:00Z')

const base = {
  description: ' Renda ',
  amount: '800,00',
  due_date: '2027-01-31',
  category_id: CATEGORY,
  planned_method: '',
  status: 'pending',
  recurrence: 'single',
  notes: '',
}

function read(fields: Record<string, string>, kind: 'income' | 'expense' = 'expense') {
  return readEntryForm(fields, { kind, today: TODAY })
}
function parsed(
  fields: Record<string, string>,
  kind: 'income' | 'expense' = 'expense',
): EntryInput {
  const result = read(fields, kind)
  if (!result.ok) throw new Error(JSON.stringify(result.fieldErrors))
  return result.data
}
const errors = (fields: Record<string, string>) => {
  const result = read(fields)
  return result.ok ? {} : result.fieldErrors
}
const rows = (input: EntryInput, kind: 'income' | 'expense' = 'expense') =>
  newEntryRows(input, { kind, timeZone: 'Europe/Lisbon', now: NOW, groupId: GROUP })

describe('readEntryForm', () => {
  it('apara o texto, lê o valor em centavos e vazio vira nulo', () => {
    expect(parsed(base)).toEqual({
      description: 'Renda',
      amountCents: 80000,
      dueDate: '2027-01-31',
      categoryId: CATEGORY,
      plannedMethod: null,
      status: 'pending',
      paidDay: null,
      notes: null,
      recurrence: { kind: 'single' },
    })
  })

  it('paciente só em receita e fornecedor só em despesa; campo que não veio não entra', () => {
    const income = parsed({ ...base, patient_id: PATIENT, supplier_name: 'X' }, 'income')
    expect(income.patientId).toBe(PATIENT)
    expect(income).not.toHaveProperty('supplierName')
    const expense = parsed({ ...base, patient_id: PATIENT, supplier_name: ' Senhorio ' })
    expect(expense.supplierName).toBe('Senhorio')
    expect(expense).not.toHaveProperty('patientId')
    expect(parsed(base, 'income')).not.toHaveProperty('patientId')
    expect(parsed({ ...base, patient_id: '' }, 'income').patientId).toBeNull()
  })

  it('venda ligada (Novo lançamento do painel da venda): só em receita, com paciente', () => {
    const SALE = 'd0000000-0000-4000-8000-00000000000d'
    const income = parsed({ ...base, patient_id: PATIENT, sale_id: SALE }, 'income')
    expect(income.saleId).toBe(SALE)
    expect(rows(income, 'income')[0]).toMatchObject({ patient_id: PATIENT, sale_id: SALE })
    expect(parsed({ ...base, patient_id: PATIENT, sale_id: SALE })).not.toHaveProperty('saleId')
    expect(parsed(base, 'income')).not.toHaveProperty('saleId')
    const bad = read({ ...base, patient_id: PATIENT, sale_id: 'x' }, 'income')
    expect(bad.ok ? {} : bad.fieldErrors).toMatchObject({ sale_id: 'invalidReference' })
    const noPatient = read({ ...base, sale_id: SALE }, 'income')
    expect(noPatient.ok ? {} : noPatient.fieldErrors).toMatchObject({ patient_id: 'required' })
  })

  it('recusa valor zero, negativo ou ilegível, e os campos obrigatórios', () => {
    for (const amount of ['0', '0,00', '-5', 'abc', '']) {
      expect(errors({ ...base, amount }).amount, amount).toBe('invalidAmount')
    }
    expect(errors({ ...base, description: '  ' }).description).toBe('required')
    expect(errors({ ...base, description: 'x'.repeat(121) }).description).toBe('tooLong')
    expect(errors({ ...base, notes: 'x'.repeat(101) }).notes).toBe('tooLong')
    expect(errors({ ...base, supplier_name: 'x'.repeat(121) }).supplier_name).toBe('tooLong')
    expect(errors({ ...base, category_id: '' }).category_id).toBe('invalidCategory')
    for (const due_date of ['', '2027-02-30', '31/01/2027', '0027-01-01']) {
      expect(errors({ ...base, due_date }).due_date, due_date).toBe('invalidDate')
    }
  })

  it('pago pede o dia, que não pode ser no futuro', () => {
    expect(errors({ ...base, status: 'paid' }).paid_day).toBe('invalidDate')
    expect(errors({ ...base, status: 'paid', paid_day: '2027-03-11' }).paid_day).toBe('futureDate')
    expect(parsed({ ...base, status: 'paid', paid_day: TODAY }).paidDay).toBe(TODAY)
    // Pendente ignora um dia que tenha sobrado no formulário.
    expect(parsed({ ...base, paid_day: TODAY }).paidDay).toBeNull()
  })

  it('repetição: intervalo da fixa e número de parcelas', () => {
    expect(errors({ ...base, recurrence: 'fixed' }).interval).toBe('invalidInterval')
    expect(parsed({ ...base, recurrence: 'fixed', interval: 'weekly' }).recurrence).toEqual({
      kind: 'fixed',
      interval: 'weekly',
    })
    for (const count of ['', '1', '61', '2,5', 'x']) {
      expect(errors({ ...base, recurrence: 'installments', count }).count, count).toBe(
        'invalidInstallments',
      )
    }
    expect(errors({ ...base, amount: '0,02', recurrence: 'installments', count: '3' }).count).toBe(
      'invalidInstallments',
    )
    expect(parsed({ ...base, recurrence: 'installments', count: '3' }).recurrence).toEqual({
      kind: 'installments',
      count: 3,
    })
  })
})

describe('newEntryRows', () => {
  it('única: uma linha, sem grupo', () => {
    expect(rows(parsed(base))).toEqual([
      {
        kind: 'expense',
        description: 'Renda',
        amount_cents: 80000,
        due_date: '2027-01-31',
        category_id: CATEGORY,
        planned_method: null,
        status: 'pending',
        paid_at: null,
        paid_method: null,
        patient_id: null,
        sale_id: null,
        supplier_name: null,
        installment_number: null,
        installment_count: null,
        recurrence_group_id: null,
        recurrence_kind: 'single',
        recurrence_interval: null,
        notes: null,
      },
    ])
  })

  it('fixa mensal: 12 linhas do mesmo grupo, sem número de parcela', () => {
    const list = rows(parsed({ ...base, recurrence: 'fixed', interval: 'monthly' }))
    expect(list).toHaveLength(12)
    expect(list.map((r) => r.due_date).slice(0, 3)).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
    ])
    for (const r of list) {
      expect(r).toMatchObject({
        amount_cents: 80000,
        recurrence_group_id: GROUP,
        recurrence_kind: 'fixed',
        recurrence_interval: 'monthly',
        installment_number: null,
      })
    }
  })

  it('parcelada: divide o total, numera, e só a primeira nasce paga', () => {
    const list = rows(
      parsed(
        {
          ...base,
          amount: '1000',
          due_date: '2027-01-15',
          recurrence: 'installments',
          count: '3',
          status: 'paid',
          paid_day: '2027-03-01',
          planned_method: 'mbway',
        },
        'income',
      ),
      'income',
    )
    expect(list.map((r) => r.amount_cents)).toEqual([33333, 33333, 33334])
    expect(list.map((r) => r.installment_number)).toEqual([1, 2, 3])
    expect(list.map((r) => r.status)).toEqual(['paid', 'pending', 'pending'])
    expect(list[0]).toMatchObject({ paid_method: 'mbway', paid_at: '2027-03-01T12:00:00.000Z' })
    expect(list[1]).toMatchObject({ paid_method: null, paid_at: null, planned_method: 'mbway' })
    for (const r of list) {
      expect(r).toMatchObject({
        installment_count: 3,
        recurrence_kind: 'installments',
        recurrence_group_id: GROUP,
        recurrence_interval: null,
      })
    }
  })
})

describe('entryChanges', () => {
  const ctx = { timeZone: 'Europe/Lisbon', now: NOW }
  const pending = { status: 'pending' as const, paid_at: null, paid_method: null }
  const paid = {
    status: 'paid' as const,
    paid_at: '2027-03-01T09:30:00+00:00',
    paid_method: 'cash',
  }

  it('não toca no que a tela não mandou nem na repetição', () => {
    const changes = entryChanges(parsed(base, 'income'), pending, ctx)
    expect(Object.keys(changes).sort()).toEqual(
      [
        'amount_cents',
        'category_id',
        'description',
        'due_date',
        'notes',
        'paid_at',
        'paid_method',
        'planned_method',
        'status',
      ].sort(),
    )
  })

  it('a forma usada de um lançamento pago pode ser corrigida, inclusive para não definida', () => {
    const fields = { ...base, status: 'paid', paid_day: '2027-03-01', planned_method: 'mbway' }
    expect(parsed(fields)).not.toHaveProperty('paidMethod')
    expect(entryChanges(parsed({ ...fields, paid_method: 'multibanco' }), paid, ctx)).toMatchObject(
      {
        paid_method: 'multibanco',
        paid_at: paid.paid_at,
      },
    )
    expect(entryChanges(parsed({ ...fields, paid_method: '' }), paid, ctx).paid_method).toBeNull()
    // Voltando a pendente, a forma que sobrou no formulário não vale.
    expect(
      entryChanges(parsed({ ...base, paid_method: 'multibanco' }), paid, ctx).paid_method,
    ).toBeNull()
  })

  it('passar a pago grava o dia e a forma prevista; voltar a pendente limpa', () => {
    const input = parsed({ ...base, status: 'paid', paid_day: TODAY, planned_method: 'mbway' })
    expect(entryChanges(input, pending, ctx)).toMatchObject({
      status: 'paid',
      paid_at: NOW.toISOString(),
      paid_method: 'mbway',
    })
    expect(entryChanges(parsed(base), paid, ctx)).toMatchObject({
      status: 'pending',
      paid_at: null,
      paid_method: null,
    })
  })

  it('continuar pago no mesmo dia mantém o instante e a forma usada', () => {
    const input = parsed({
      ...base,
      status: 'paid',
      paid_day: '2027-03-01',
      planned_method: 'mbway',
    })
    expect(entryChanges(input, paid, ctx)).toMatchObject({
      paid_at: paid.paid_at,
      paid_method: 'cash',
    })
    const moved = parsed({ ...base, status: 'paid', paid_day: '2027-03-02' })
    expect(entryChanges(moved, paid, ctx)).toMatchObject({
      paid_at: '2027-03-02T12:00:00.000Z',
      paid_method: 'cash',
    })
  })
})
