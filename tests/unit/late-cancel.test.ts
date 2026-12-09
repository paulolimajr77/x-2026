// Prazo para desmarcar ou remarcar sem perder a sessão (tarefa 1.34): a prévia do aviso da tela e as
// contas de "sessão usada". Só funções puras: quem decide de verdade é o banco (pgTAP 394); aqui
// vale a mesma regra, para o aviso nunca contradizer o que o banco vai gravar.
import { describe, expect, it } from 'vitest'
import { cardBadge, monthDayCounts } from '@/lib/agenda/badges'
import {
  appointmentOccupiesSale,
  appointmentUsesSession,
  lateCancelPreview,
} from '@/lib/agenda/late-cancel'

const NOW = '2027-03-10T12:00:00.000Z'
const HOUR = 3_600_000
const MINUTE = 60_000
const at = (offsetMs: number) => new Date(Date.parse(NOW) + offsetMs).toISOString()
const OLD = at(-2 * 24 * HOUR) // marcada há dois dias

describe('lateCancelPreview(startsAt, createdAt, now, deadlineHours)', () => {
  it('faltam 5 h com prazo de 24 h: fora do prazo, faltam 5', () => {
    expect(lateCancelPreview(at(5 * HOUR), OLD, NOW, 24)).toEqual({ late: true, hoursLeft: 5 })
  })

  it('faltam 30 h com prazo de 24 h: dentro do prazo', () => {
    expect(lateCancelPreview(at(30 * HOUR), OLD, NOW, 24)).toEqual({ late: false, hoursLeft: 30 })
  })

  it('prazo 0 desliga: ninguém perde, mesmo faltando 5 h', () => {
    expect(lateCancelPreview(at(5 * HOUR), OLD, NOW, 0)).toEqual({ late: false, hoursLeft: 5 })
  })

  it('marcação criada há 10 min se desmarca sem perda', () => {
    expect(lateCancelPreview(at(5 * HOUR), at(-10 * MINUTE), NOW, 24).late).toBe(false)
  })

  it('criada há 20 min já perde (passou dos 15 min)', () => {
    expect(lateCancelPreview(at(5 * HOUR), at(-20 * MINUTE), NOW, 24).late).toBe(true)
  })

  it('criada há exatamente 15 min ainda não perde (o banco compara "mais de 15 min")', () => {
    expect(lateCancelPreview(at(5 * HOUR), at(-15 * MINUTE), NOW, 24).late).toBe(false)
  })

  it('faltando exatamente o prazo não perde; um minuto a menos perde (o banco compara "depois")', () => {
    expect(lateCancelPreview(at(24 * HOUR), OLD, NOW, 24).late).toBe(false)
    expect(lateCancelPreview(at(24 * HOUR - MINUTE), OLD, NOW, 24).late).toBe(true)
  })

  it('consulta que já começou: fora do prazo e sem horas restantes (nunca negativo)', () => {
    expect(lateCancelPreview(at(-HOUR), OLD, NOW, 24)).toEqual({ late: true, hoursLeft: 0 })
  })

  it('prazo máximo de 168 h: faltando 100 h já está fora do prazo', () => {
    expect(lateCancelPreview(at(100 * HOUR), OLD, NOW, 168)).toEqual({ late: true, hoursLeft: 100 })
  })

  it('não lê o relógio da máquina: só o "agora" recebido decide', () => {
    const later = at(7 * HOUR)
    expect(lateCancelPreview(at(30 * HOUR), OLD, later, 24).late).toBe(true)
  })
})

describe('appointmentUsesSession (mesma regra de app.appointment_uses_session)', () => {
  it('realizada e falta contam', () => {
    expect(appointmentUsesSession({ status: 'done', lateCancel: false })).toBe(true)
    expect(appointmentUsesSession({ status: 'no_show', lateCancel: false })).toBe(true)
  })

  it('desmarcada fora do prazo conta como usada', () => {
    expect(appointmentUsesSession({ status: 'cancelled', lateCancel: true })).toBe(true)
  })

  it('desmarcada dentro do prazo e agendada não contam', () => {
    expect(appointmentUsesSession({ status: 'cancelled', lateCancel: false })).toBe(false)
    expect(appointmentUsesSession({ status: 'scheduled', lateCancel: false })).toBe(false)
  })
})

describe('appointmentOccupiesSale ("ocupa sessão da venda": status <> cancelled ou late_cancel)', () => {
  it('agendada, realizada e falta ocupam', () => {
    expect(appointmentOccupiesSale({ status: 'scheduled', lateCancel: false })).toBe(true)
    expect(appointmentOccupiesSale({ status: 'done', lateCancel: false })).toBe(true)
    expect(appointmentOccupiesSale({ status: 'no_show', lateCancel: false })).toBe(true)
  })

  it('desmarcada fora do prazo ainda ocupa a sessão', () => {
    expect(appointmentOccupiesSale({ status: 'cancelled', lateCancel: true })).toBe(true)
  })

  it('desmarcada dentro do prazo libera a sessão', () => {
    expect(appointmentOccupiesSale({ status: 'cancelled', lateCancel: false })).toBe(false)
  })
})

describe('selo e contador do Mês separam "Desmarcado fora do prazo" de Desmarcado e de Falta', () => {
  const ENDED = '2027-03-10T11:00:00.000Z'

  it('cardBadge: cancelada com a marca ganha o selo próprio; sem a marca segue "cancelled"', () => {
    expect(cardBadge('cancelled', ENDED, NOW, true)).toBe('late_cancelled')
    expect(cardBadge('cancelled', ENDED, NOW, false)).toBe('cancelled')
    expect(cardBadge('cancelled', ENDED, NOW)).toBe('cancelled')
  })

  it('cardBadge: a marca não muda os outros selos', () => {
    expect(cardBadge('no_show', ENDED, NOW, false)).toBe('no_show')
    expect(cardBadge('done', ENDED, NOW, false)).toBe('done')
  })

  it('monthDayCounts: o fora do prazo tem contador próprio e sai do contador de Desmarcado', () => {
    expect(
      monthDayCounts(
        [
          { status: 'cancelled', endsAt: ENDED, lateCancel: true },
          { status: 'cancelled', endsAt: ENDED, lateCancel: true },
          { status: 'cancelled', endsAt: ENDED, lateCancel: false },
          { status: 'cancelled', endsAt: ENDED },
          { status: 'no_show', endsAt: ENDED },
        ],
        NOW,
      ),
    ).toEqual({ done: 0, noShow: 1, cancelled: 2, lateCancelled: 2, unrecorded: 0 })
  })
})
