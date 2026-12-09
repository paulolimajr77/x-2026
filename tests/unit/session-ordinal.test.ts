import { describe, expect, it } from 'vitest'
import { sessionOrdinal, type SessionAppointment } from '@/lib/patients/session-ordinal'

function appointment(
  id: string,
  startsAt: string,
  extra: Partial<SessionAppointment> = {},
): SessionAppointment {
  return { id, saleId: 'venda-1', status: 'done', startsAt, ...extra }
}

describe('posição da sessão no pacote ("Pacote N de M")', () => {
  it('conta pela data, em qualquer ordem de entrada', () => {
    const list = [
      appointment('c', '2026-12-15T11:00:00+00:00'),
      appointment('a', '2026-12-01T11:00:00+00:00'),
      appointment('b', '2026-12-08T11:00:00+00:00'),
    ]
    expect(sessionOrdinal(list, 'a')).toBe(1)
    expect(sessionOrdinal(list, 'b')).toBe(2)
    expect(sessionOrdinal(list, 'c')).toBe(3)
  })

  it('realizada, falta e agendada contam', () => {
    const list = [
      appointment('a', '2026-12-01T11:00:00+00:00', { status: 'done' }),
      appointment('b', '2026-12-08T11:00:00+00:00', { status: 'no_show' }),
      appointment('c', '2026-12-15T11:00:00+00:00', { status: 'scheduled' }),
    ]
    expect(sessionOrdinal(list, 'b')).toBe(2)
    expect(sessionOrdinal(list, 'c')).toBe(3)
  })

  it('desmarcada não conta na posição das outras', () => {
    const list = [
      appointment('a', '2026-12-01T11:00:00+00:00'),
      appointment('x', '2026-12-08T11:00:00+00:00', { status: 'cancelled' }),
      appointment('b', '2026-12-15T11:00:00+00:00'),
    ]
    expect(sessionOrdinal(list, 'b')).toBe(2)
  })

  it('desmarcada fora do prazo continua contando (1.34)', () => {
    const list = [
      appointment('a', '2026-12-01T11:00:00+00:00'),
      appointment('x', '2026-12-08T11:00:00+00:00', { status: 'cancelled', lateCancel: true }),
      appointment('b', '2026-12-15T11:00:00+00:00'),
    ]
    expect(sessionOrdinal(list, 'x')).toBe(2)
    expect(sessionOrdinal(list, 'b')).toBe(3)
  })

  it('a própria desmarcada não tem posição', () => {
    const list = [appointment('x', '2026-12-08T11:00:00+00:00', { status: 'cancelled' })]
    expect(sessionOrdinal(list, 'x')).toBeNull()
  })

  it('marcação de outra venda ou avulsa não entra na contagem', () => {
    const list = [
      appointment('outra', '2026-12-01T11:00:00+00:00', { saleId: 'venda-2' }),
      appointment('avulsa', '2026-12-02T11:00:00+00:00', { saleId: null }),
      appointment('a', '2026-12-08T11:00:00+00:00'),
    ]
    expect(sessionOrdinal(list, 'a')).toBe(1)
    expect(sessionOrdinal(list, 'outra')).toBe(1)
  })

  it('avulsa não tem posição', () => {
    const list = [
      appointment('a', '2026-12-01T11:00:00+00:00', { saleId: null }),
      appointment('b', '2026-12-08T11:00:00+00:00', { saleId: null }),
    ]
    expect(sessionOrdinal(list, 'b')).toBeNull()
  })

  it('id que não está na lista é null', () => {
    expect(sessionOrdinal([], 'a')).toBeNull()
    expect(sessionOrdinal([appointment('a', '2026-12-01T11:00:00+00:00')], 'z')).toBeNull()
  })

  it('mesmo horário desempata pelo id', () => {
    const list = [
      appointment('b', '2026-12-01T11:00:00+00:00'),
      appointment('a', '2026-12-01T11:00:00+00:00'),
    ]
    expect(sessionOrdinal(list, 'a')).toBe(1)
    expect(sessionOrdinal(list, 'b')).toBe(2)
  })

  it('ordena pelo instante, não pelo texto da data', () => {
    const list = [
      appointment('depois', '2026-12-15T09:00:00+00:00'),
      appointment('antes', '2026-12-15T10:00:00+02:00'),
    ]
    expect(sessionOrdinal(list, 'antes')).toBe(1)
    expect(sessionOrdinal(list, 'depois')).toBe(2)
  })
})
