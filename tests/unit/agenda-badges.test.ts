// Selos de situação do cartão e as contas do Mês.
import { describe, expect, it } from 'vitest'
import { cardBadge, monthDayCounts } from '@/lib/agenda/badges'

const NOW = '2027-03-10T12:00:00.000Z'

describe('cardBadge', () => {
  it('agendado que ainda não terminou não tem selo', () => {
    expect(cardBadge('scheduled', '2027-03-10T12:30:00.000Z', NOW)).toBeNull()
  })

  it('agendado que terminou há 1 minuto fica sem registro', () => {
    expect(cardBadge('scheduled', '2027-03-10T11:59:00.000Z', NOW)).toBe('unrecorded')
  })

  it('agendado que termina agora já conta como sem registro', () => {
    expect(cardBadge('scheduled', NOW, NOW)).toBe('unrecorded')
  })

  it('cada situação do banco tem o seu selo', () => {
    expect(cardBadge('done', '2027-03-10T11:00:00.000Z', NOW)).toBe('done')
    expect(cardBadge('no_show', '2027-03-10T11:00:00.000Z', NOW)).toBe('no_show')
    expect(cardBadge('cancelled', '2027-03-10T11:00:00.000Z', NOW)).toBe('cancelled')
  })
})

describe('monthDayCounts', () => {
  it('dia vazio: tudo zero', () => {
    expect(monthDayCounts([], NOW)).toEqual({ done: 0, noShow: 0, cancelled: 0, unrecorded: 0 })
  })

  it('ignora o agendado que ainda não terminou', () => {
    expect(
      monthDayCounts(
        [
          { status: 'scheduled', endsAt: '2027-03-10T12:30:00.000Z' },
          { status: 'scheduled', endsAt: '2027-03-10T11:00:00.000Z' },
        ],
        NOW,
      ),
    ).toEqual({ done: 0, noShow: 0, cancelled: 0, unrecorded: 1 })
  })

  it('conta cada situação', () => {
    expect(
      monthDayCounts(
        [
          { status: 'done', endsAt: '2027-03-10T09:00:00.000Z' },
          { status: 'done', endsAt: '2027-03-10T10:00:00.000Z' },
          { status: 'no_show', endsAt: '2027-03-10T11:00:00.000Z' },
          { status: 'cancelled', endsAt: '2027-03-10T11:00:00.000Z' },
          { status: 'scheduled', endsAt: '2027-03-10T11:30:00.000Z' },
          { status: 'scheduled', endsAt: '2027-03-10T18:00:00.000Z' },
        ],
        NOW,
      ),
    ).toEqual({ done: 2, noShow: 1, cancelled: 1, unrecorded: 1 })
  })
})
