import { describe, expect, it } from 'vitest'
import { formatReceipt } from '@/lib/finance/receipt-format'
import type { Receipt } from '@/lib/finance/details'

const receipt: Receipt = {
  clinic: { name: 'Clínica Alfa', tax_id: null, email: null, city: 'Porto', address: null },
  payer: { name: 'Ana Souza', tax_id: null },
  description: 'Sessão',
  amount_cents: 15000,
  currency: 'BRL',
  timezone: 'America/Sao_Paulo',
  // 01:30 em UTC ainda é o dia 10 em São Paulo.
  paid_at: '2027-03-11T01:30:00+00:00',
  paid_method: 'pix',
  method_name: 'Pix',
}

describe('formatReceipt', () => {
  it('valor na moeda e idioma da clínica; data no fuso da clínica', () => {
    const out = formatReceipt(receipt, 'pt-BR', 'BRL')
    expect(out.amount.replace(/\s/g, ' ')).toBe('R$ 150,00')
    expect(out.paidOn).toBe('10/03/2027')
  })

  it('pt-PT em euros; a mesma hora cai noutro dia no fuso de Lisboa', () => {
    const out = formatReceipt(
      { ...receipt, currency: 'EUR', timezone: 'Europe/Lisbon' },
      'pt-PT',
      'EUR',
    )
    expect(out.amount.replace(/\s/g, ' ')).toBe('150,00 €')
    expect(out.paidOn).toBe('11/03/2027')
  })

  it('a forma é o nome atual; sem nome, cai na chave gravada; sem nenhuma, vazio', () => {
    expect(formatReceipt(receipt, 'pt-BR', 'BRL').method).toBe('Pix')
    expect(formatReceipt({ ...receipt, method_name: null }, 'pt-BR', 'BRL').method).toBe('pix')
    expect(
      formatReceipt({ ...receipt, method_name: null, paid_method: null }, 'pt-BR', 'BRL').method,
    ).toBe('')
  })

  it('cidade e data do rodapé: sem cidade, só a data', () => {
    expect(formatReceipt(receipt, 'pt-BR', 'BRL').place).toBe('Porto')
    expect(
      formatReceipt({ ...receipt, clinic: { ...receipt.clinic, city: null } }, 'pt-BR', 'BRL')
        .place,
    ).toBe('')
  })
})
