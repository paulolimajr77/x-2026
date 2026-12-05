// Textos da lista e do recibo que dependem de plural e de partes opcionais (ICU), nos dois idiomas.
import { createTranslator } from 'next-intl'
import { describe, expect, it } from 'vitest'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const MESSAGES = { 'pt-BR': ptBR, 'pt-PT': ptPT } as const
const t = (locale: 'pt-BR' | 'pt-PT') =>
  createTranslator({ locale, messages: MESSAGES[locale], namespace: 'finance' })

describe('selo de vencimento (item.dueBadge)', () => {
  it('pt-BR: vencido, hoje e a vencer, com singular e plural', () => {
    const f = t('pt-BR')
    expect(f('item.dueBadge', { kind: 'overdue', days: 9 })).toBe('Vencido há 9 dias')
    expect(f('item.dueBadge', { kind: 'overdue', days: 1 })).toBe('Vencido há 1 dia')
    expect(f('item.dueBadge', { kind: 'today', days: 0 })).toBe('Vence hoje')
    expect(f('item.dueBadge', { kind: 'soon', days: 2 })).toBe('Vence em 2 dias')
    expect(f('item.dueBadge', { kind: 'soon', days: 1 })).toBe('Vence em 1 dia')
  })

  it('pt-PT: texto próprio do idioma, com singular e plural', () => {
    const f = t('pt-PT')
    expect(f('item.dueBadge', { kind: 'overdue', days: 9 })).toBe('Venceu há 9 dias')
    expect(f('item.dueBadge', { kind: 'overdue', days: 1 })).toBe('Venceu há 1 dia')
    expect(f('item.dueBadge', { kind: 'today', days: 0 })).toBe('Vence hoje')
    expect(f('item.dueBadge', { kind: 'soon', days: 2 })).toBe('Vence dentro de 2 dias')
    expect(f('item.dueBadge', { kind: 'soon', days: 1 })).toBe('Vence dentro de 1 dia')
  })
})

describe('repetição fixa (item.fixedEvery)', () => {
  it('mostra o intervalo', () => {
    expect(t('pt-BR')('item.fixedEvery', { interval: 'monthly' })).toBe('Fixa · mensal')
    expect(t('pt-PT')('item.fixedEvery', { interval: 'quarterly' })).toBe('Fixa · trimestral')
  })
})

describe('cartões (cards.overdueDetail)', () => {
  it('N vencidos · valor, com singular', () => {
    expect(t('pt-BR')('cards.overdueDetail', { count: 2, amount: '300,00 €' })).toBe(
      '2 vencidos · 300,00 €',
    )
    expect(t('pt-PT')('cards.overdueDetail', { count: 1, amount: '100,00 €' })).toBe(
      '1 vencido · 100,00 €',
    )
  })
})

describe('recibo', () => {
  const base = {
    payer: 'Ana Souza',
    taxId: '123.456.789-09',
    amount: 'R$ 150,00',
    description: 'Sessão de fisioterapia',
    date: '10/03/2027',
    method: 'Pix',
  }
  it('pt-BR: título e frase completa', () => {
    const f = t('pt-BR')
    expect(f('receipt.title')).toBe('Recibo')
    expect(f('receipt.body', { ...base, hasTaxId: 'yes', hasMethod: 'yes' })).toBe(
      'Recebemos de Ana Souza, documento 123.456.789-09, a quantia de R$ 150,00, referente a Sessão de fisioterapia, pago em 10/03/2027 por Pix.',
    )
  })
  it('sem documento e sem forma, a frase continua inteira', () => {
    const f = t('pt-BR')
    const text = f('receipt.body', { ...base, hasTaxId: 'no', hasMethod: 'no' })
    expect(text).toBe(
      'Recebemos de Ana Souza a quantia de R$ 150,00, referente a Sessão de fisioterapia, pago em 10/03/2027.',
    )
    expect(text).not.toMatch(/[{}]/)
  })
  it('pt-PT: comprovativo não fiscal e rodapé', () => {
    const f = t('pt-PT')
    expect(f('receipt.title')).toBe('Comprovativo de pagamento (não fiscal)')
    expect(f('receipt.footer')).toBe('Este documento não substitui a fatura.')
  })
})
