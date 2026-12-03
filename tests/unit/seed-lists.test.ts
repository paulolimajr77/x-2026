// As listas que a migration de pacientes semeia têm de ser as mesmas do app: os convênios de
// lib/country e as 8 chaves de canal de origem (com texto nos dois idiomas).
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { getCountryConfig, type CountryCode } from '@/lib/country'
import { LEAD_CHANNEL_KEYS } from '@/lib/patients/schema'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const sql = readFileSync(
  fileURLToPath(new URL('../../supabase/migrations/20261202000900_patients.sql', import.meta.url)),
  'utf8',
)
const quoted = (block: string) => [...block.matchAll(/'([^']+)'/g)].map((m) => m[1])
const capture = (pattern: RegExp) => {
  const match = sql.match(pattern)
  expect(match, String(pattern)).not.toBeNull()
  return quoted(match![1])
}

describe('listas semeadas pela migration', () => {
  it('os canais aceitos pela tabela são as 8 chaves do app', () => {
    expect(LEAD_CHANNEL_KEYS).toHaveLength(8)
    expect(capture(/default_key text check \(default_key in\s*\(([^)]+)\)/)).toEqual([
      ...LEAD_CHANNEL_KEYS,
    ])
  })

  it('a semeadura cria as mesmas 8 chaves', () => {
    expect(capture(/from unnest\(array\[([^\]]+)\]\) as k/)).toEqual([...LEAD_CHANNEL_KEYS])
  })

  it.each(['BR', 'PT'] as CountryCode[])('convênios de %s batem com lib/country', (country) => {
    expect(capture(new RegExp(`when '${country}' then array\\[([^\\]]+)\\]`))).toEqual([
      ...getCountryConfig(country).insuranceStarterList,
    ])
  })

  it.each([
    ['pt-BR', ptBR],
    ['pt-PT', ptPT],
  ])('%s: todo canal padrão tem nome', (_, messages) => {
    const channels = (messages as unknown as { patients?: { channels?: { keys?: object } } })
      .patients?.channels?.keys
    expect(Object.keys(channels ?? {}).sort()).toEqual([...LEAD_CHANNEL_KEYS].sort())
  })
})
