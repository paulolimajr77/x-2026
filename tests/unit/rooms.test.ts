import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { AGENDA_COLOR_KEYS } from '@/lib/agenda/colors'
import { ROOM_ICON_COMPONENTS } from '@/components/settings/rooms/room-icons'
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

const ICONS_20 = [
  'default',
  'therapy',
  'pilates',
  'assessment',
  'recovery',
  'equipment',
  'hydro',
  'home_care',
  'massage',
  'consult',
  'kids',
  'mind',
  'bones',
  'eye',
  'dental',
  'lab',
  'video',
  'group',
  'office',
  'beauty',
]

const migration = () =>
  readFileSync(
    fileURLToPath(
      new URL('../../supabase/migrations/20261208003400_room_color_icons.sql', import.meta.url),
    ),
    'utf8',
  )

describe('ROOM_ICONS', () => {
  it('tem as 20 opções (as 8 de antes e as 12 novas), na ordem', () => {
    expect([...ROOM_ICONS]).toEqual(ICONS_20)
  })
  it('cada ícone tem componente de desenho', () => {
    for (const icon of ROOM_ICONS) expect(ROOM_ICON_COMPONENTS[icon], icon).toBeTruthy()
  })
  it('o banco aceita exatamente esses ícones, na mesma ordem', () => {
    const sql = migration()
    const block = /rooms_icon_check[\s\S]*?array\[([\s\S]*?)\]/.exec(sql)![1]
    expect([...block.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])).toEqual([...ROOM_ICONS])
  })
  it('a cor padrão no banco é petrol e a regra usa a paleta da agenda', () => {
    const sql = migration()
    expect(sql).toMatch(/color\s+text\s+not null\s+default\s+'petrol'/)
    expect(sql).toMatch(/rooms_color_check[\s\S]*?app\.agenda_color_keys\(\)/)
  })
})

describe('roomSchema', () => {
  const ok = {
    name: 'Sala Pilates',
    capacity: 4,
    description: null,
    icon: 'pilates',
    color: 'petrol',
  }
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
  it.each([...AGENDA_COLOR_KEYS])('aceita a cor %s da paleta', (color) => {
    expect(roomSchema.safeParse({ ...ok, color }).success).toBe(true)
  })
  it('recusa cor fora da paleta (violet é só da IA) e cor faltando', () => {
    expect(roomSchema.safeParse({ ...ok, color: 'violet' }).success).toBe(false)
    expect(roomSchema.safeParse({ ...ok, color: '#9A2F63' }).success).toBe(false)
    const semCor: Record<string, unknown> = { ...ok }
    delete semCor.color
    expect(roomSchema.safeParse(semCor).success).toBe(false)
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
  it('lê a cor do formulário; sem o campo, petrol', () => {
    const base = { name: 'A', capacity_mode: 'unlimited', icon: 'default' }
    expect(parseRoomForm(form({ ...base, color: 'wine' }))).toMatchObject({ color: 'wine' })
    expect(parseRoomForm(form(base))).toMatchObject({ color: 'petrol' })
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
