import { createTranslator } from 'next-intl'
import { describe, expect, it } from 'vitest'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import { statusAuthorLine } from '@/lib/agenda/status-author'

const br = createTranslator({ locale: 'pt-BR', messages: ptBR, namespace: 'agenda' })
const pt = createTranslator({ locale: 'pt-PT', messages: ptPT, namespace: 'agenda' })
const change = {
  at: '2027-03-07T14:30:00Z',
  byName: 'Ana Costa',
  origin: 'ui',
}

describe('statusAuthorLine', () => {
  it('pessoa: situação, nome, dia e hora', () => {
    expect(statusAuthorLine(change, 'done', 'Europe/Lisbon', 'pt-PT', pt)).toBe(
      'Realizado por Ana Costa em 07/03 às 14:30',
    )
  })

  it('volta para Agendado também diz quem', () => {
    expect(statusAuthorLine(change, 'scheduled', 'Europe/Lisbon', 'pt-PT', pt)).toBe(
      'Agendado por Ana Costa em 07/03 às 14:30',
    )
  })

  it('agente', () => {
    expect(
      statusAuthorLine(
        { ...change, byName: null, origin: 'ai_agent' },
        'cancelled',
        'America/Sao_Paulo',
        'pt-BR',
        br,
      ),
    ).toBe('Desmarcado pelo agente em 07/03 às 11:30')
  })

  it('assistente diz quem confirmou', () => {
    expect(
      statusAuthorLine({ ...change, origin: 'assistant' }, 'no_show', 'Europe/Lisbon', 'pt-PT', pt),
    ).toBe('Falta pelo assistente (confirmado por Ana Costa) em 07/03 às 14:30')
  })

  it('o dia é o do fuso da clínica na virada', () => {
    const late = { ...change, at: '2027-03-08T01:30:00Z' }
    expect(statusAuthorLine(late, 'done', 'America/Sao_Paulo', 'pt-BR', br)).toContain(
      '07/03 às 22:30',
    )
    expect(statusAuthorLine(late, 'done', 'Europe/Lisbon', 'pt-PT', pt)).toContain('08/03 às 01:30')
  })

  it('sem troca registrada ou sem quem: nada', () => {
    expect(statusAuthorLine(null, 'scheduled', 'Europe/Lisbon', 'pt-PT', pt)).toBeNull()
    expect(
      statusAuthorLine({ ...change, byName: null }, 'done', 'Europe/Lisbon', 'pt-PT', pt),
    ).toBeNull()
  })
})
