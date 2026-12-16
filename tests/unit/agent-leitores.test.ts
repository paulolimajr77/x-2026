import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LEITORES, QUEM_LE } from '@/lib/ai/agents/leitores'

// Colunas da versão, lidas dos tipos gerados do banco (bloco Row de ai_agent_versions).
const versionColumns = (): string[] => {
  const types = readFileSync(join(process.cwd(), 'lib/supabase/database.types.ts'), 'utf8')
  const start = types.indexOf('      ai_agent_versions: {')
  const row = types.slice(types.indexOf('Row: {', start))
  const body = row.slice(row.indexOf('{') + 1, row.indexOf('\n        }\n'))
  return [...body.matchAll(/^\s{10}([a-z_0-9]+)\??:/gm)].map((match) => match[1] as string)
}

describe('mapa campo → quem lê (lição do Deskcomm: controle que ninguém lê mente)', () => {
  it('toda coluna da versão tem leitor nomeado, e o mapa não guarda coluna que sumiu', () => {
    const columns = versionColumns()
    expect(columns.length).toBeGreaterThan(50)
    expect(Object.keys(LEITORES).sort()).toEqual([...columns].sort())
  })

  it('cada coluna tem ao menos um leitor, de uma tarefa conhecida', () => {
    for (const [column, readers] of Object.entries(LEITORES)) {
      expect(readers.length, column).toBeGreaterThan(0)
      for (const reader of readers)
        expect(Object.keys(QUEM_LE), `${column}: ${reader}`).toContain(reader)
    }
  })

  it('os campos de cada seção do desenho têm o leitor combinado no plano', () => {
    expect(LEITORES.trigger_config).toEqual(['2.11a'])
    expect(LEITORES.handoff_notice).toEqual(['2.14'])
    expect(LEITORES.team_pause_minutes).toEqual(['2.14'])
    expect(LEITORES.send_intake_form).toEqual(['2.17'])
    expect(LEITORES.send_payment_details_when).toEqual(['2.17'])
    expect(LEITORES.charge_on_booking).toEqual(['2.11b'])
    expect(LEITORES.register_dependent_at).toEqual(['2.11b'])
    expect(LEITORES.knowledge_scope).toEqual(['2.12b'])
    expect(LEITORES.split_max_messages).toEqual(['2.11a'])
    expect(LEITORES.max_actions).toEqual(['2.11a', '2.13'])
    expect(LEITORES.reply_cap_count).toEqual(['2.11a', '2.13'])
  })

  it('as chaves do administrador (e quem e quando) são lidas só pela 2.11b', () => {
    for (const key of [
      'charge_on_booking',
      'charge_on_booking_by',
      'charge_on_booking_at',
      'register_dependent',
      'register_dependent_by',
      'register_dependent_at',
    ]) {
      expect(LEITORES[key as keyof typeof LEITORES], key).toEqual(['2.11b'])
    }
  })
})
