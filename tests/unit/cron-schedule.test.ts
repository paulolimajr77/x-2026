// Núcleo puro do agendador (porte de lib/agent-engine/cron/schedule.ts do Deskcomm, 4e3f6b12b4),
// com as viradas de hora de Lisboa e de São Paulo. O banco está em UTC.
import { describe, expect, it } from 'vitest'
import {
  classifyFireError,
  computeInitialRunAt,
  computeNextRunAt,
  nextCronTime,
  retryBackoffMs,
  staggerOffsetMs,
} from '@/lib/cron/schedule'

const at = (iso: string) => Date.parse(iso)
const iso = (ms: number) => new Date(ms).toISOString()
const next = (expr: string, tz: string, after: string) => iso(nextCronTime(expr, tz, at(after)))

describe('nextCronTime', () => {
  it('09:00 de Lisboa muda de UTC na virada de 29/03 e de 25/10 de 2026', () => {
    const daily = (after: string) => next('0 9 * * *', 'Europe/Lisbon', after)
    expect(daily('2026-03-28T10:00:00Z')).toBe('2026-03-29T08:00:00.000Z')
    expect(daily('2026-03-27T10:00:00Z')).toBe('2026-03-28T09:00:00.000Z')
    expect(daily('2026-10-24T10:00:00Z')).toBe('2026-10-25T09:00:00.000Z')
    expect(daily('2026-10-23T10:00:00Z')).toBe('2026-10-24T08:00:00.000Z')
  })

  it('São Paulo: 09:00 é 12:00 UTC o ano todo', () => {
    expect(next('0 9 * * *', 'America/Sao_Paulo', '2026-12-31T23:00:00Z')).toBe(
      '2027-01-01T12:00:00.000Z',
    )
  })

  it('dia da semana e dia do mês restritos: qualquer um dos dois (Vixie)', () => {
    expect(next('0 0 13 * 5', 'UTC', '2026-03-01T00:00:00Z')).toBe('2026-03-06T00:00:00.000Z')
  })

  it.each(['todo dia', '60 * * * *', '* * *', '*/0 * * * *'])('recusa "%s"', (expr) => {
    expect(() => nextCronTime(expr, 'UTC', 0)).toThrow()
  })

  it('31 de fevereiro e fuso inexistente são recusados', () => {
    expect(() => nextCronTime('0 0 31 2 *', 'UTC', at('2026-01-01T00:00:00Z'))).toThrow()
    expect(() => nextCronTime('0 0 * * *', 'Marte/Olimpo', 0)).toThrow()
    // A expressão impossível varre um ano minuto a minuto antes de desistir (igual ao Deskcomm).
  }, 60_000)
})

describe('próximo disparo', () => {
  it('o espalhamento é determinístico e fica dentro da janela', () => {
    expect(staggerOffsetMs('contato-1', 60_000)).toBe(staggerOffsetMs('contato-1', 60_000))
    expect(staggerOffsetMs('contato-1', 60_000)).toBeLessThan(60_000)
    expect(staggerOffsetMs('contato-1', 0)).toBe(0)
    const offsets = new Set(
      Array.from({ length: 50 }, (_, i) => staggerOffsetMs(`contato-${i}`, 60_000)),
    )
    expect(offsets.size).toBeGreaterThan(40)
  })

  it("'at' dispara na hora marcada e não repete", () => {
    const spec = { kind: 'at' as const, at: new Date('2026-05-01T10:00:00Z') }
    expect(computeInitialRunAt(spec, 0, 0, 'x')).toEqual(spec.at)
    expect(computeNextRunAt(spec, 0, 0, 0, 'x')).toBeNull()
  })

  it("'every' pula o que venceu com o worker parado: sem rajada", () => {
    const spec = { kind: 'every' as const, intervalMs: 60_000 }
    expect(computeNextRunAt(spec, 0, 3_600_000, 0, 'x')).toEqual(new Date(3_660_000))
  })

  it('recuo da falha e classificação por SQLSTATE', () => {
    expect([1, 2, 3].map((n) => retryBackoffMs(n, 30_000))).toEqual([30_000, 60_000, 120_000])
    expect(retryBackoffMs(40, 30_000)).toBe(86_400_000)
    expect(classifyFireError({ code: '23514' })).toBe('permanent')
    expect(classifyFireError({ code: '22023' })).toBe('permanent')
    expect(classifyFireError({ code: '08006' })).toBe('transient')
    expect(classifyFireError(new Error('x'))).toBe('transient')
  })
})
