// Como uma resposta vira bolhas, quando se pode enviar e o que conta como texto repetido.
import { describe, expect, it } from 'vitest'
import { isInitiated, isRepeated, planSend, secondsUntilWindow } from '@/lib/agent/send-plan'
import { effectiveProtection } from '@/lib/channels/pacing'

const zero = () => 0
const texts = (text: string, opts: Parameters<typeof planSend>[1] = {}) =>
  planSend(text, { random: zero, ...opts }).map((b) => b.text)

describe('planSend: bolhas', () => {
  it('uma por parágrafo; vazio não vira bolha', () => {
    expect(texts('Olá!\n\nTudo bem?')).toEqual(['Olá!', 'Tudo bem?'])
    expect(texts('Olá!\n  \n\n\nTudo bem?\n\n')).toEqual(['Olá!', 'Tudo bem?'])
    expect(texts('linha um\nlinha dois')).toEqual(['linha um\nlinha dois'])
    expect(planSend('')).toEqual([])
    expect(planSend('  \n\n  ')).toEqual([])
  })

  it.each([
    ['- ', '- ', '- '],
    ['• ', '• ', '• '],
    ['1. ', '2. ', '3. '],
  ])('lista (%s) não se parte', (a, b, c) => {
    const out = texts(`Horários:\n\n${a}um\n\n${b}dois\n\n${c}três`)
    expect(out).toHaveLength(2)
    expect(out[0]).toBe('Horários:')
    expect(out[1]!.split(/\n+/)).toEqual([`${a}um`, `${b}dois`, `${c}três`])
  })

  it('acima do máximo (3), o resto junta na última', () => {
    const out = texts('p1\n\np2\n\np3\n\np4\n\np5')
    expect(out.slice(0, 2)).toEqual(['p1', 'p2'])
    expect(out).toHaveLength(3)
    expect(out[2]!.split(/\n+/)).toEqual(['p3', 'p4', 'p5'])
    expect(texts('p1\n\np2', { maxBubbles: 1 })).toHaveLength(1)
  })
})

describe('planSend: tempo a escrever', () => {
  const ms = (chars: number, opts: Parameters<typeof planSend>[1]) =>
    planSend('a'.repeat(chars), opts)[0]!.typingMs

  it('22 ms por letra mais até 800 ms de acaso, entre 1200 e 7500', () => {
    expect(ms(100, { random: zero })).toBe(2200)
    expect(ms(100, { random: () => 0.5 })).toBe(2600)
    expect(ms(5, { random: zero })).toBe(1200)
    expect(ms(1000, { random: zero })).toBe(7500)
  })

  it('os limites são configuráveis', () => {
    const opts = { random: zero, delayPerCharMs: 10, delayMinMs: 100, delayMaxMs: 500 }
    expect(ms(30, opts)).toBe(300)
    expect(ms(5, opts)).toBe(100)
    expect(ms(100, opts)).toBe(500)
  })
})

describe('isInitiated', () => {
  const now = new Date('2026-12-14T12:00:00Z')
  const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString()

  it.each<[string | null, string | null, boolean]>([
    [ago(1), ago(0.5), false],
    [ago(30), ago(40), false],
    [ago(30), null, false],
    [ago(30), ago(10), true],
    [null, ago(10), true],
    [null, null, true],
  ])('inbound %s, outbound %s -> %s', (lastInboundAt, lastOutboundAt, expected) => {
    expect(isInitiated({ lastInboundAt, lastOutboundAt }, now)).toBe(expected)
  })
})

describe('secondsUntilWindow', () => {
  const p = effectiveProtection({})
  // Dezembro: Lisboa = UTC. 14 = segunda, 18 = sexta, 20 = domingo.
  const wait = (iso: string, initiated: boolean, protection = p) =>
    secondsUntilWindow(protection, 'Europe/Lisbon', initiated, new Date(`${iso}Z`))

  it('resposta: das 7 às 22, qualquer dia', () => {
    expect(wait('2026-12-14T10:00:00', false)).toBe(0)
    expect(wait('2026-12-14T07:00:00', false)).toBe(0)
    expect(wait('2026-12-14T06:00:00', false)).toBe(3600)
    expect(wait('2026-12-14T22:00:00', false)).toBe(9 * 3600)
    expect(wait('2026-12-20T10:00:00', false)).toBe(0)
  })

  it('iniciada: das 9 às 19, nos dias marcados', () => {
    expect(wait('2026-12-14T09:00:00', true)).toBe(0)
    expect(wait('2026-12-14T08:00:00', true)).toBe(3600)
    expect(wait('2026-12-14T19:00:00', true)).toBe(14 * 3600)
    expect(wait('2026-12-18T19:00:00', true)).toBe(62 * 3600)
  })

  it('domingo só com sundays', () => {
    expect(wait('2026-12-20T10:00:00', true)).toBe(23 * 3600)
    expect(wait('2026-12-20T10:00:00', true, effectiveProtection({ sundays: true }))).toBe(0)
  })

  it('nenhum dia possível: 86400', () => {
    expect(wait('2026-12-14T10:00:00', true, effectiveProtection({ initiateDays: [] }))).toBe(86400)
  })

  it('o fuso da proteção vence o da clínica', () => {
    const sp = effectiveProtection({ timezone: 'America/Sao_Paulo' })
    expect(wait('2026-12-14T09:00:00', false, sp)).toBe(3600)
  })
})

describe('isRepeated', () => {
  const p = effectiveProtection({})
  const text = 'alfa beta gama delta epsilon zeta eta teta iota capa'
  const other = 'um texto completamente diferente do primeiro'

  it('link de pagamento ou Pix repetido não conta como repetição (como no Deskcomm)', () => {
    const link =
      'Segue o link para pagar a sua consulta: https://pay.clinica.example/abc123 obrigada!'
    expect(isRepeated(link, [link, link, link], p)).toBe(false)
    const plain = 'Segue o endereço da clínica: https://clinica.example/onde-estamos obrigada!'
    expect(isRepeated(plain, [plain, plain, plain], p)).toBe(true)
  })

  it('duas cópias recentes (padrão) já é repetido; uma não', () => {
    expect(isRepeated(text, [text], p)).toBe(false)
    expect(isRepeated(text, [text, other, text], p)).toBe(true)
  })

  it('não liga a maiúsculas nem a espaços', () => {
    const shout = `  ${text.toUpperCase().replaceAll(' ', '   ')} `
    expect(isRepeated(text, [shout, shout], p)).toBe(true)
  })

  it('semelhança por palavras a partir de 0,8', () => {
    const eight = 'alfa beta gama delta epsilon zeta eta teta'
    const seven = 'alfa beta gama delta epsilon zeta eta'
    expect(isRepeated(text, [eight, eight], p)).toBe(true)
    expect(isRepeated(text, [seven, seven], p)).toBe(false)
  })

  it('texto de até 15 letras nunca é repetido', () => {
    expect(isRepeated('abcde fghij klm', Array(5).fill('abcde fghij klm'), p)).toBe(false)
    expect(isRepeated('abcde fghij klmn', Array(5).fill('abcde fghij klmn'), p)).toBe(true)
  })

  it('link do Meet diferente não faz o texto ser outro', () => {
    const text = (code: string) => `Sala da consulta: https://meet.google.com/${code}`
    const sent = [text('aaa-bbbb-ccc'), text('ddd-eeee-fff')]
    expect(isRepeated(text('ggg-hhhh-iii'), sent, effectiveProtection({}))).toBe(true)
  })

  it('só olha os primeiros repeatWindow (mais novos primeiro)', () => {
    const small = effectiveProtection({ repeatWindow: 5 })
    expect(isRepeated(text, [...Array(5).fill(other), text, text], small)).toBe(false)
    expect(isRepeated(text, [text, text, ...Array(5).fill(other)], small)).toBe(true)
  })
})
