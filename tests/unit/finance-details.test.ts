import { describe, expect, it } from 'vitest'
import { contactRowSchema, receiptSchema, saleSummarySchema } from '@/lib/finance/details'

const sale = {
  sale_id: '5a215000-0000-4000-8000-0000000000a1',
  patient_id: 'f2150000-0000-4000-8000-0000000000a1',
  patient_name: 'Ana Alves',
  service_id: 'e2150000-0000-4000-8000-0000000000a1',
  service_name: 'Fisioterapia',
  kind: 'package',
  quantity: 5,
  total_cents: 65000,
  payment_mode: 'installments',
  sold_on: '2027-03-01',
  cancelled_at: null,
  balance: { quantity: 5, consumed: 0, scheduled: 0, remaining: 5, unscheduled: 5 },
}

describe('formas devolvidas pelo banco', () => {
  it('resumo da venda: parcela com e sem valor', () => {
    const withMoney = saleSummarySchema.safeParse({
      ...sale,
      installments: [
        { n: 1, count: 3, state: 'paid', amount_cents: 21666, due_date: '2027-04-01' },
      ],
    })
    const without = saleSummarySchema.safeParse({
      ...sale,
      installments: [{ n: 2, count: 3, state: 'overdue' }],
    })
    expect(withMoney.success).toBe(true)
    expect(without.success).toBe(true)
  })

  it('resumo da venda: situação desconhecida é recusada', () => {
    expect(
      saleSummarySchema.safeParse({
        ...sale,
        installments: [{ n: 1, count: 1, state: 'other' }],
      }).success,
    ).toBe(false)
  })

  it('contato: telefone fora do padrão é recusado', () => {
    expect(contactRowSchema.safeParse({ first_name: 'Ana', phone_e164: '912345678' }).success).toBe(
      false,
    )
    expect(
      contactRowSchema.safeParse({ first_name: 'Ana', phone_e164: '+351912345678' }).success,
    ).toBe(true)
  })

  it('recibo: aceita campos de contato nulos e exige o valor', () => {
    const receipt = {
      clinic: { name: 'Clínica Alfa', tax_id: null, email: null, city: null, address: null },
      payer: { name: 'Ana Alves', tax_id: null },
      description: 'Sessão',
      amount_cents: 12345,
      currency: 'EUR',
      timezone: 'Europe/Lisbon',
      paid_at: '2027-03-05T10:00:00+00:00',
      paid_method: 'mbway',
      method_name: null,
    }
    expect(receiptSchema.safeParse(receipt).success).toBe(true)
    expect(receiptSchema.safeParse({ ...receipt, amount_cents: 0 }).success).toBe(false)
  })
})
