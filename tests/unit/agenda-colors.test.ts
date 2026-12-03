import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { AGENDA_COLORS, AGENDA_COLOR_KEYS, nextAgendaColor } from '@/lib/agenda/colors'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

describe('cores da agenda', () => {
  it('são as 12 do desenho, nesta ordem (violeta é só da IA)', () => {
    expect(AGENDA_COLORS.map((c) => [c.key, c.hex])).toEqual([
      ['petrol', '#0A6E78'],
      ['blue', '#2563C9'],
      ['terracotta', '#B4532A'],
      ['wine', '#9A2F63'],
      ['green', '#2C6E3F'],
      ['mustard', '#8A6A00'],
      ['red', '#B3261E'],
      ['indigo', '#4B5BB5'],
      ['cyan', '#00838F'],
      ['brown', '#6D4C41'],
      ['slate', '#546E7A'],
      ['pink', '#C2185B'],
    ])
  })

  it('o banco aceita exatamente essas chaves, na mesma ordem', () => {
    const sql = readFileSync(
      fileURLToPath(
        new URL('../../supabase/migrations/20261202000800_my_profile.sql', import.meta.url),
      ),
      'utf8',
    )
    const block = /function app\.agenda_color_keys\(\)[\s\S]*?array\[([\s\S]*?)\]/.exec(sql)![1]
    expect([...block.matchAll(/'([a-z]+)'/g)].map((m) => m[1])).toEqual([...AGENDA_COLOR_KEYS])
  })

  it('a próxima cor é a menos usada; empate segue a ordem da lista', () => {
    expect(nextAgendaColor([])).toBe('petrol')
    expect(nextAgendaColor(['petrol'])).toBe('blue')
    expect(nextAgendaColor(['blue'])).toBe('petrol')
    expect(nextAgendaColor([...AGENDA_COLOR_KEYS, 'petrol'])).toBe('blue')
  })

  it('cada cor tem nome nas duas línguas', () => {
    for (const key of AGENDA_COLOR_KEYS) {
      expect((ptBR.agendaColors as Record<string, string>)[key], key).toBeTruthy()
      expect((ptPT.agendaColors as Record<string, string>)[key], key).toBeTruthy()
    }
  })
})
