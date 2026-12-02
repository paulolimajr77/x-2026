import { describe, expect, it } from 'vitest'
import {
  ROOM_ICONS,
  capacityLabelParts,
  mapRoomDbError,
  parseRoomForm,
  roomSchema,
} from '@/lib/rooms'

function form(values: Record<string, string>): FormData {
  const f = new FormData()
  for (const [k, v] of Object.entries(values)) f.set(k, v)
  return f
}

describe('ROOM_ICONS', () => {
  it('tem as 8 opções do desenho, na ordem', () => {
    expect([...ROOM_ICONS]).toEqual([
      'default',
      'therapy',
      'pilates',
      'assessment',
      'recovery',
      'equipment',
      'hydro',
      'home_care',
    ])
  })
})

describe('roomSchema', () => {
  const ok = { name: 'Sala Pilates', capacity: 4, description: null, icon: 'pilates' }
  it('aceita sala válida e apara o nome', () => {
    expect(roomSchema.parse({ ...ok, name: '  Sala Pilates  ' }).name).toBe('Sala Pilates')
  })
  it('capacidade nula significa sem limite', () => {
    expect(roomSchema.parse({ ...ok, capacity: null }).capacity).toBeNull()
  })
  it.each([0, 100, -1, 1.5])('recusa capacidade %s', (capacity) => {
    expect(roomSchema.safeParse({ ...ok, capacity }).success).toBe(false)
  })
  it.each([1, 99])('aceita capacidade %s', (capacity) => {
    expect(roomSchema.safeParse({ ...ok, capacity }).success).toBe(true)
  })
  it('recusa nome vazio ou só espaços, e nome com mais de 60', () => {
    expect(roomSchema.safeParse({ ...ok, name: '   ' }).success).toBe(false)
    expect(roomSchema.safeParse({ ...ok, name: 'x'.repeat(61) }).success).toBe(false)
    expect(roomSchema.safeParse({ ...ok, name: 'x'.repeat(60) }).success).toBe(true)
  })
  it('recusa descrição acima de 200 e ícone fora da lista', () => {
    expect(roomSchema.safeParse({ ...ok, description: 'x'.repeat(201) }).success).toBe(false)
    expect(roomSchema.safeParse({ ...ok, icon: 'foguete' }).success).toBe(false)
  })
  it('descrição vazia vira nula', () => {
    expect(roomSchema.parse({ ...ok, description: '   ' }).description).toBeNull()
  })
})

describe('parseRoomForm', () => {
  it('sem limite ignora o número', () => {
    expect(
      parseRoomForm(
        form({
          name: 'A',
          capacity_mode: 'unlimited',
          capacity: '4',
          description: '',
          icon: 'default',
        }),
      ),
    ).toMatchObject({ capacity: null })
  })
  it('com limite lê o número', () => {
    expect(
      parseRoomForm(
        form({
          name: 'A',
          capacity_mode: 'limited',
          capacity: '4',
          description: '',
          icon: 'default',
        }),
      ),
    ).toMatchObject({ capacity: 4 })
  })
  it('com limite e número inválido deixa passar o inválido para o esquema recusar', () => {
    const raw = parseRoomForm(
      form({ name: 'A', capacity_mode: 'limited', capacity: 'abc', icon: 'default' }),
    )
    expect(roomSchema.safeParse(raw).success).toBe(false)
    const zero = parseRoomForm(
      form({ name: 'A', capacity_mode: 'limited', capacity: '0', icon: 'default' }),
    )
    expect(roomSchema.safeParse(zero).success).toBe(false)
  })
})

describe('mapRoomDbError', () => {
  it('nome repetido (23505) vira nameTaken', () => {
    expect(mapRoomDbError({ code: '23505' })).toBe('nameTaken')
  })
  it('violação de RLS (42501) vira forbidden', () => {
    expect(mapRoomDbError({ code: '42501' })).toBe('forbidden')
  })
  it('capacidade fora da faixa (23514) vira invalidValue', () => {
    expect(mapRoomDbError({ code: '23514' })).toBe('invalidValue')
  })
  it('o resto vira generic', () => {
    expect(mapRoomDbError({ code: 'XX000' })).toBe('generic')
  })
})

describe('capacityLabelParts', () => {
  it('nulo = ilimitada; número = simultâneos', () => {
    expect(capacityLabelParts(null)).toEqual({ kind: 'unlimited' })
    expect(capacityLabelParts(4)).toEqual({ kind: 'limited', count: 4 })
  })
})
