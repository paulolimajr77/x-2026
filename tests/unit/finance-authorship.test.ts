import { describe, expect, it } from 'vitest'
import { createTranslator } from 'next-intl'
import { authorshipLine, authorshipStamp } from '@/lib/finance/authorship'
import ptBR from '../../messages/pt-BR.json'

const translator = createTranslator({ locale: 'pt-BR', messages: ptBR, namespace: 'finance' })
const t = (key: string, values?: Record<string, string>) =>
  translator(`authorship.${key}` as never, values as never)

const ana = { name: 'Ana Costa', active: true }
const line = (over: Partial<Parameters<typeof authorshipLine>[0]>) =>
  authorshipLine({ who: ana, origin: 'ui', at: '04/12, 14:32', ...over }, t)

describe('authorshipLine', () => {
  it('pessoa na tela ou pela API: o nome e o momento', () => {
    expect(line({})).toBe('Ana Costa · 04/12, 14:32')
    expect(line({ origin: 'api' })).toBe('Ana Costa · 04/12, 14:32')
  })

  it('ex-membro aparece marcado', () => {
    expect(line({ who: { name: 'Ana Costa', active: false } })).toBe(
      'Ana Costa (ex-membro) · 04/12, 14:32',
    )
  })

  it('cada origem automática tem o seu texto', () => {
    expect(line({ origin: 'ai_agent', who: null })).toBe('Agente de IA · 04/12, 14:32')
    expect(line({ origin: 'assistant' })).toBe(
      'Assistente, confirmado por Ana Costa · 04/12, 14:32',
    )
    expect(line({ origin: 'system', who: null })).toBe('Sistema · 04/12, 14:32')
    expect(line({ origin: 'automation', who: null })).toBe('Sistema · 04/12, 14:32')
    expect(line({ origin: 'support' })).toBe('Suporte da plataforma · 04/12, 14:32')
  })

  it('sem dado: não registrado', () => {
    expect(line({ who: null, origin: null })).toBe('não registrado · 04/12, 14:32')
    expect(line({ who: null })).toBe('não registrado · 04/12, 14:32')
    expect(line({ who: null, origin: 'assistant' })).toBe(
      'Assistente, confirmado por não registrado · 04/12, 14:32',
    )
  })

  it('lançamento automático diz de onde veio', () => {
    expect(line({ source: 'sale' })).toBe('Ana Costa · pela venda · 04/12, 14:32')
    expect(line({ source: 'appointment' })).toBe('Ana Costa · pelo agendamento · 04/12, 14:32')
  })
})

describe('authorshipStamp', () => {
  it('dia e hora no fuso da clínica', () => {
    expect(authorshipStamp('2027-12-04T14:32:10Z', 'pt-PT', 'Europe/Lisbon')).toBe('04/12, 14:32')
    expect(authorshipStamp('2027-12-05T01:30:00Z', 'pt-BR', 'America/Sao_Paulo')).toBe(
      '04/12, 22:30',
    )
  })

  it('o meio-dia exato é o instante gravado para um dia passado: mostra só o dia', () => {
    expect(authorshipStamp('2027-12-04T15:00:00.000Z', 'pt-BR', 'America/Sao_Paulo')).toBe('04/12')
  })
})
