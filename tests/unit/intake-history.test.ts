// Histórico do pedido de dados (1.38): resumo do cabeçalho da ficha, rótulos de canal e de
// situação em pt-BR e pt-PT, e o filtro novo da lista. Módulo puro: lib/patients/intake-history.ts.
import { createTranslator } from 'next-intl'
import { describe, expect, it } from 'vitest'
import { PATIENT_FILTERS, isPatientFilter, parseListParams } from '@/lib/patients/list'
import {
  INTAKE_CHANNELS,
  INTAKE_STATUSES,
  intakeHistorySummary,
  isIntakeChannel,
  type IntakeHistoryRow,
} from '@/lib/patients/intake-history'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const ZONE = 'Europe/Lisbon'
const row = (over: Partial<IntakeHistoryRow>): IntakeHistoryRow => ({
  id: 'r',
  channel: 'copy',
  status: 'open',
  createdAt: '2026-12-08T10:00:00Z',
  createdByName: 'Ana',
  usedAt: null,
  expiresAt: '2026-12-15T10:00:00Z',
  consent: null,
  ...over,
})
const filled = row({ status: 'filled', usedAt: '2026-12-05T15:30:00Z' })
const open = row({ status: 'open' })
const expired = row({ status: 'expired', expiresAt: '2026-12-01T10:00:00Z' })
const replaced = row({ status: 'replaced' })

// O tradutor tipado só aceita chaves do catálogo; o teste varre chaves em texto, então usa a forma solta.
type Tr = (key: string, values?: Record<string, string | number>) => string
const t = (locale: 'pt-BR' | 'pt-PT'): Tr =>
  createTranslator({
    locale,
    messages: locale === 'pt-BR' ? ptBR : ptPT,
    namespace: 'patients.intake.history',
  }) as unknown as Tr
const text = (rows: IntakeHistoryRow[], locale: 'pt-BR' | 'pt-PT' = 'pt-BR') => {
  const s = intakeHistorySummary(rows, locale, ZONE)
  return s && t(locale)(s.key, { count: s.count, date: s.date ?? '' })
}

describe('resumo do cabeçalho da ficha', () => {
  it('sem pedido nenhum não há resumo', () => {
    expect(intakeHistorySummary([], 'pt-BR', ZONE)).toBeNull()
  })

  it('o último foi preenchido: conta tudo e mostra a data do preenchimento', () => {
    expect(text([filled, replaced, expired])).toBe(
      'Pedidos de dados: 3 · último preenchido em 05/12',
    )
  })

  it('o último está aberto: mostra até quando vale', () => {
    expect(text([open, filled])).toBe('Pedidos de dados: 2 · último aberto até 15/12')
  })

  it('o último venceu sem resposta', () => {
    expect(text([expired])).toBe('Pedidos de dados: 1 · último sem resposta')
  })

  it('o resumo olha o primeiro da lista (o mais novo), não o melhor', () => {
    expect(text([expired, filled])).toBe('Pedidos de dados: 2 · último sem resposta')
  })

  it('a data é a do dia na clínica, não a do UTC', () => {
    const late = row({ status: 'filled', usedAt: '2026-12-05T23:30:00Z' })
    expect(intakeHistorySummary([late], 'pt-BR', 'Asia/Tokyo')?.date).toBe('06/12')
  })

  it('pt-PT usa as mesmas frases', () => {
    expect(text([filled], 'pt-PT')).toBe('Pedidos de dados: 1 · último preenchido em 05/12')
  })
})

describe('rótulos', () => {
  it.each(['pt-BR', 'pt-PT'] as const)('%s: todo canal e toda situação têm texto', (locale) => {
    const tr = t(locale)
    for (const c of INTAKE_CHANNELS) expect(tr(`channel.${c}`)).not.toContain('channel.')
    for (const s of INTAKE_STATUSES) {
      expect(tr(`status.${s}`, { date: '05/12' })).not.toContain('status.')
    }
    expect(tr('channel.none')).not.toContain('channel.')
  })

  it('pt-PT: "Ligação criada por Copiar" e as quatro situações', () => {
    const tr = t('pt-PT')
    expect(tr('createdBy', { channel: tr('channel.copy') })).toBe('Ligação criada por Copiar')
    expect(tr('status.filled', { date: '05/12/2026' })).toBe('Preenchido em 05/12/2026')
    expect(tr('status.replaced')).toBe('Substituído por outro pedido')
    expect(tr('status.expired')).toBe('Venceu sem resposta')
    expect(tr('status.open', { date: '15/12/2026' })).toBe('Aberto até 15/12/2026')
    expect(tr('channel.none')).toBe('não registado')
  })

  it('pt-BR diz "Link criado por"; o texto nunca diz "mensagem enviada"', () => {
    const tr = t('pt-BR')
    expect(tr('createdBy', { channel: 'WhatsApp' })).toBe('Link criado por WhatsApp')
    for (const messages of [ptBR, ptPT]) {
      const history = JSON.stringify(messages.patients.intake.history)
      expect(history).not.toMatch(/enviad/i)
    }
  })

  it('canais conhecidos', () => {
    expect([...INTAKE_CHANNELS]).toEqual(['whatsapp', 'copy', 'email'])
    expect(isIntakeChannel('copy')).toBe(true)
    expect(isIntakeChannel('sms')).toBe(false)
    expect(isIntakeChannel(null)).toBe(false)
  })
})

describe('textos de erro do aceite', () => {
  it.each(['pt-BR', 'pt-PT'] as const)('%s: chaves novas existem', (locale) => {
    const errors = (locale === 'pt-BR' ? ptBR : ptPT).patients.intake.errors
    for (const key of ['consentNotFound', 'alreadyRevoked', 'invalidReason']) {
      expect(errors).toHaveProperty(key)
    }
  })
})

describe('filtro "Dados pedidos sem resposta"', () => {
  it('entra na lista de filtros e vem da URL', () => {
    expect(PATIENT_FILTERS).toContain('intake_pending')
    expect(isPatientFilter('intake_pending')).toBe(true)
    expect(parseListParams({ filtro: 'intake_pending' }).filter).toBe('intake_pending')
  })

  it.each(['pt-BR', 'pt-PT'] as const)('%s: a pílula tem o texto do plano', (locale) => {
    const messages = locale === 'pt-BR' ? ptBR : ptPT
    expect(messages.patients.filters.intakePending).toBe('Dados pedidos sem resposta')
  })
})
