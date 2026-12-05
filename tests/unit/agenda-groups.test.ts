import { describe, expect, it } from 'vitest'
import { groupAppointments, type GroupItem } from '@/lib/agenda/groups'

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
