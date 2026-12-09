import { describe, expect, it } from 'vitest'
import {
  entrySpan,
  groupAppointments,
  groupBadge,
  groupPrefill,
  groupSummary,
  joinState,
  type GroupItem,
} from '@/lib/agenda/groups'

const GROUP_SERVICES = new Set(['yoga', 'pilates'])

function item(overrides: Partial<GroupItem> = {}): GroupItem {
  return {
    id: 'appt-1',
    serviceId: 'yoga',
    professionalId: 'prof-1',
    roomId: 'room-1',
    day: '2027-03-10',
    startMin: 9 * 60,
    status: 'scheduled',
    ...overrides,
  }
}

describe('groupAppointments', () => {
  it('lista vazia devolve lista vazia', () => {
    expect(groupAppointments([], GROUP_SERVICES)).toEqual([])
  })

  it('três itens da mesma turma viram um grupo de três', () => {
    const entries = groupAppointments(
      [item({ id: 'a' }), item({ id: 'b' }), item({ id: 'c' })],
      GROUP_SERVICES,
    )
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ kind: 'group', key: '2027-03-10|540|yoga|prof-1|room-1' })
    const entry = entries[0]
    if (entry.kind !== 'group') throw new Error('esperava um grupo')
    expect(entry.items.map((i) => i.id)).toEqual(['a', 'b', 'c'])
  })

  it('sala diferente separa a turma', () => {
    const entries = groupAppointments(
      [item({ id: 'a' }), item({ id: 'b', roomId: 'room-2' })],
      GROUP_SERVICES,
    )
    expect(entries).toHaveLength(2)
    expect(entries.map((e) => (e.kind === 'group' ? e.key : 'single'))).toEqual([
      '2027-03-10|540|yoga|prof-1|room-1',
      '2027-03-10|540|yoga|prof-1|room-2',
    ])
  })

  it('dia, horário, profissional ou serviço diferentes separam', () => {
    const cases: Partial<GroupItem>[] = [
      { day: '2027-03-11' },
      { startMin: 10 * 60 },
      { professionalId: 'prof-2' },
      { serviceId: 'pilates' },
    ]
    for (const change of cases) {
      const entries = groupAppointments(
        [item({ id: 'a' }), item({ id: 'b', ...change })],
        GROUP_SERVICES,
      )
      expect(entries).toHaveLength(2)
      expect(entries.every((e) => e.kind === 'group')).toBe(true)
    }
  })

  it('serviço que não é de grupo nunca agrupa', () => {
    const entries = groupAppointments(
      [item({ id: 'a', serviceId: 'consulta' }), item({ id: 'b', serviceId: 'consulta' })],
      GROUP_SERVICES,
    )
    expect(entries).toEqual([
      { kind: 'single', item: expect.objectContaining({ id: 'a' }) },
      { kind: 'single', item: expect.objectContaining({ id: 'b' }) },
    ])
  })

  it('sem sala vira atendimento individual', () => {
    expect(groupAppointments([item({ roomId: null })], GROUP_SERVICES)).toEqual([
      { kind: 'single', item: expect.objectContaining({ id: 'appt-1' }) },
    ])
  })

  it('cancelado vira atendimento individual, mesmo com sala e serviço de grupo', () => {
    const entries = groupAppointments([item({ id: 'a', status: 'cancelled' })], GROUP_SERVICES)
    expect(entries).toHaveLength(1)
    expect(entries[0].kind).toBe('single')
  })

  it('falta e atendido entram na turma', () => {
    const entries = groupAppointments(
      [item({ id: 'a', status: 'done' }), item({ id: 'b', status: 'no_show' })],
      GROUP_SERVICES,
    )
    expect(entries).toHaveLength(1)
    const entry = entries[0]
    if (entry.kind !== 'group') throw new Error('esperava um grupo')
    expect(entry.items.map((i) => i.id)).toEqual(['a', 'b'])
  })

  it('um único item já é uma turma de um', () => {
    const entries = groupAppointments([item({ id: 'a' })], GROUP_SERVICES)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ kind: 'group' })
    const entry = entries[0]
    if (entry.kind !== 'group') throw new Error('esperava um grupo')
    expect(entry.items.map((i) => i.id)).toEqual(['a'])
  })

  it('mantém a ordem da primeira aparição e junta itens intercalados', () => {
    const entries = groupAppointments(
      [
        item({ id: 'a' }),
        item({ id: 'single', serviceId: 'consulta' }),
        item({ id: 'b' }),
        item({ id: 'other', roomId: 'room-2' }),
        item({ id: 'c' }),
      ],
      GROUP_SERVICES,
    )
    expect(entries.map((e) => (e.kind === 'group' ? e.key : `single:${e.item.id}`))).toEqual([
      '2027-03-10|540|yoga|prof-1|room-1',
      'single:single',
      '2027-03-10|540|yoga|prof-1|room-2',
    ])
    const first = entries[0]
    if (first.kind !== 'group') throw new Error('esperava um grupo')
    expect(first.items.map((i) => i.id)).toEqual(['a', 'b', 'c'])
  })

  it('preserva os mesmos objetos recebidos', () => {
    const a = item({ id: 'a' })
    const b = item({ id: 'b' })
    const entries = groupAppointments([a, b], GROUP_SERVICES)
    const entry = entries[0]
    if (entry.kind !== 'group') throw new Error('esperava um grupo')
    expect(entry.items[0]).toBe(a)
    expect(entry.items[1]).toBe(b)
  })

  it('lista e itens congelados não quebram', () => {
    const a = item({ id: 'a' })
    const b = item({ id: 'b' })
    Object.freeze(a)
    Object.freeze(b)
    const items: GroupItem[] = [a, b]
    Object.freeze(items)
    const entries = groupAppointments(items, GROUP_SERVICES)
    const entry = entries[0]
    if (entry.kind !== 'group') throw new Error('esperava um grupo')
    expect(entry.items).toEqual([a, b])
  })
})

// ---------------------------------------------------------------------------
// 1.18: o que o cartão e o painel da turma mostram (lógica pura)
// ---------------------------------------------------------------------------
describe('groupSummary (rótulo "Turma · 3/4")', () => {
  it('conta só Agendado e Realizado, como a lotação da sala no banco', () => {
    const items = [
      item({ id: 'a', status: 'scheduled' }),
      item({ id: 'b', status: 'done' }),
      item({ id: 'c', status: 'no_show' }),
    ]
    expect(groupSummary(items, 4)).toEqual({ enrolled: 2, capacity: 4, full: false })
  })

  it('cheia quando os matriculados chegam à capacidade', () => {
    const items = [item({ id: 'a' }), item({ id: 'b' }), item({ id: 'c' })]
    expect(groupSummary(items, 3)).toEqual({ enrolled: 3, capacity: 3, full: true })
  })

  it('sala sem limite nunca fica cheia', () => {
    const items = [item({ id: 'a' }), item({ id: 'b' })]
    expect(groupSummary(items, null)).toEqual({ enrolled: 2, capacity: null, full: false })
  })
})

describe('groupBadge (selo só quando todos têm a mesma situação)', () => {
  const PAST = '2027-03-10T10:00:00Z'
  const NOW = '2027-03-10T12:00:00Z'
  const FUTURE = '2027-03-10T14:00:00Z'

  it('todos realizados: o selo é Realizado', () => {
    const items = [
      { status: 'done' as const, endsAt: PAST },
      { status: 'done' as const, endsAt: PAST },
    ]
    expect(groupBadge(items, NOW)).toBe('done')
  })

  it('todos agendados que já terminaram: o selo é Sem registro', () => {
    const items = [
      { status: 'scheduled' as const, endsAt: PAST },
      { status: 'scheduled' as const, endsAt: PAST },
    ]
    expect(groupBadge(items, NOW)).toBe('unrecorded')
  })

  it('situações diferentes: sem selo', () => {
    const items = [
      { status: 'done' as const, endsAt: PAST },
      { status: 'no_show' as const, endsAt: PAST },
    ]
    expect(groupBadge(items, NOW)).toBeNull()
  })

  it('todos agendados no futuro: sem selo', () => {
    const items = [{ status: 'scheduled' as const, endsAt: FUTURE }]
    expect(groupBadge(items, NOW)).toBeNull()
  })
})

describe('groupPrefill ("Adicionar à turma" abre o Agendar preenchido)', () => {
  it('leva serviço, profissional, sala, dia e hora da turma', () => {
    expect(groupPrefill(item({ startMin: 9 * 60 + 30 }))).toEqual({
      serviceId: 'yoga',
      professionalId: 'prof-1',
      roomId: 'room-1',
      date: '2027-03-10',
      time: '09:30',
    })
  })
})

describe('joinState (botão "Adicionar à turma")', () => {
  const base = { used: 1, capacity: 3, allowedProfessionalIds: null, professionalId: 'prof-1' }

  it('com vaga e profissional liberado: pode', () => {
    expect(joinState(base)).toBe('ok')
  })

  it('sala cheia (ocupação da sala, não só a turma): desabilitado', () => {
    expect(joinState({ ...base, used: 3 })).toBe('full')
  })

  it('sala sem limite nunca enche', () => {
    expect(joinState({ ...base, used: 30, capacity: null })).toBe('ok')
  })

  it('ocupação ainda não carregada: desabilitado', () => {
    expect(joinState({ ...base, used: null })).toBe('unknown')
  })

  it('profissional da turma já não faz o serviço (1.10d): desabilitado', () => {
    expect(joinState({ ...base, allowedProfessionalIds: ['prof-2'] })).toBe('professional')
    expect(joinState({ ...base, allowedProfessionalIds: ['prof-1', 'prof-2'] })).toBe('ok')
  })

  it('a lista de profissionais vale antes da lotação', () => {
    expect(joinState({ ...base, used: 3, allowedProfessionalIds: ['prof-2'] })).toBe('professional')
  })
})

describe('entrySpan (a turma ocupa um lugar só na coluna)', () => {
  it('turma: id é a chave, vai do primeiro início ao último fim', () => {
    const a = { ...item({ id: 'a' }), durationMin: 60 }
    const b = { ...item({ id: 'b' }), durationMin: 90 }
    const [entry] = groupAppointments([a, b], GROUP_SERVICES)
    expect(entrySpan(entry)).toEqual({
      id: '2027-03-10|540|yoga|prof-1|room-1',
      startMin: 540,
      endMin: 630,
    })
  })

  it('atendimento individual: id e horário do próprio', () => {
    const c = { ...item({ id: 'c', serviceId: 'consulta' }), durationMin: 30 }
    const [entry] = groupAppointments([c], GROUP_SERVICES)
    expect(entrySpan(entry)).toEqual({ id: 'c', startMin: 540, endMin: 570 })
  })
})
