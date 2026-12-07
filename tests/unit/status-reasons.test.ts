import { createTranslator } from 'next-intl'
import { describe, expect, it } from 'vitest'
import ptBR from '../../messages/pt-BR.json' with { type: 'json' }
import ptPT from '../../messages/pt-PT.json' with { type: 'json' }
import {
  cleanNote,
  needsReason,
  parseReason,
  reasonLine,
  reasonsFor,
  reorder,
  type StatusReason,
} from '@/lib/agenda/status-reason'

const reason = (label: string, extra: Partial<StatusReason> = {}): StatusReason => ({
  id: label,
  label,
  appliesNoShow: true,
  appliesCancelled: true,
  active: true,
  sort: 0,
  ...extra,
})

describe('reasonsFor', () => {
  const list = [
    reason('Outro', { sort: 8 }),
    reason('Esqueceu', { sort: 1, appliesCancelled: false }),
    reason('Viagem', { sort: 2, appliesNoShow: false }),
    reason('Antigo', { sort: 3, active: false }),
  ]

  it('só os ativos que valem para a situação, na ordem da clínica', () => {
    expect(reasonsFor(list, 'no_show').map((r) => r.label)).toEqual(['Esqueceu', 'Outro'])
    expect(reasonsFor(list, 'cancelled').map((r) => r.label)).toEqual(['Viagem', 'Outro'])
  })

  it('só Falta e Desmarcado pedem motivo', () => {
    expect(['scheduled', 'done', 'cancelled', 'no_show'].filter(needsReason)).toEqual([
      'cancelled',
      'no_show',
    ])
  })
})

describe('cleanNote', () => {
  it('apara; só espaços é vazio', () => {
    expect(cleanNote('  ligou  ')).toBe('ligou')
    expect(cleanNote('   ')).toBeNull()
  })

  it('quebra de linha do formulário conta uma vez só', () => {
    const crlf = String.fromCharCode(13, 10)
    const lf = String.fromCharCode(10)
    const typed = ['x'.repeat(100), 'y'.repeat(99)]
    expect(cleanNote(typed.join(crlf))).toBe(typed.join(lf))
  })

  it('até 200 caracteres', () => {
    expect(cleanNote('x'.repeat(200))).toBe('x'.repeat(200))
    expect(cleanNote('x'.repeat(201))).toBeUndefined()
  })
})

describe('reasonLine', () => {
  const br = createTranslator({ locale: 'pt-BR', messages: ptBR, namespace: 'agenda' })
  const pt = createTranslator({ locale: 'pt-PT', messages: ptPT, namespace: 'agenda' })

  it('situação e motivo', () => {
    expect(reasonLine('no_show', 'Esqueceu', pt)).toBe('Falta · Esqueceu')
    expect(reasonLine('cancelled', 'Outro', br)).toBe('Desmarcado · Outro')
  })

  it('falta e desmarcação antigas: sem motivo registrado', () => {
    expect(reasonLine('no_show', null, br)).toBe('Falta · Sem motivo registrado')
    expect(reasonLine('cancelled', null, pt)).toBe('Desmarcado · Sem motivo registado')
  })

  it('Agendado e Realizado não têm linha', () => {
    expect(reasonLine('scheduled', null, br)).toBeNull()
    expect(reasonLine('done', 'Outro', br)).toBeNull()
  })
})

describe('parseReason', () => {
  const input = { label: ' Chuva ', appliesNoShow: true, appliesCancelled: false }

  it('texto aparado', () => {
    expect(parseReason(input)).toEqual({ ok: true, value: { ...input, label: 'Chuva' } })
  })

  it('texto de 1 a 60 caracteres e ao menos uma situação', () => {
    expect(parseReason({ ...input, label: '  ' })).toEqual({ ok: false, error: 'invalidLabel' })
    expect(parseReason({ ...input, label: 'x'.repeat(61) })).toEqual({
      ok: false,
      error: 'invalidLabel',
    })
    expect(parseReason({ ...input, appliesNoShow: false })).toEqual({
      ok: false,
      error: 'noSituation',
    })
  })
})

describe('reorder', () => {
  it('sobe e desce um lugar; nas pontas não muda', () => {
    expect(reorder(['a', 'b', 'c'], 'b', 'up')).toEqual(['b', 'a', 'c'])
    expect(reorder(['a', 'b', 'c'], 'b', 'down')).toEqual(['a', 'c', 'b'])
    expect(reorder(['a', 'b', 'c'], 'a', 'up')).toEqual(['a', 'b', 'c'])
    expect(reorder(['a', 'b', 'c'], 'z', 'down')).toEqual(['a', 'b', 'c'])
  })
})
