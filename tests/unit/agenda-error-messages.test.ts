import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

// Toda chave que `lib/agenda/action-helpers.ts` pode devolver precisa ter texto no painel do atendimento
// (agenda.schedule.errors), nos dois idiomas; senão a pessoa vê só "generic".
const source = readFileSync('lib/agenda/action-helpers.ts', 'utf8')
const block = source.slice(source.indexOf('const DB_ERRORS'), source.indexOf('function dbKey'))
const keys = [...new Set([...block.matchAll(/\]?,\s*'([A-Za-z]+)'\]/g)].map((m) => m[1]))]

describe('erros do banco da agenda no painel do atendimento', () => {
  it('encontra as chaves do DB_ERRORS', () => {
    expect(keys.length).toBeGreaterThan(10)
    expect(keys).toContain('patientArchived')
  })

  for (const [name, messages] of [
    ['pt-BR', ptBR],
    ['pt-PT', ptPT],
  ] as const) {
    it(`${name}: cada chave tem texto em agenda.schedule.errors`, () => {
      const errors = messages.agenda.schedule.errors as Record<string, string>
      const missing = [...keys, 'forbidden', 'invalidReference', 'generic'].filter(
        (k) => !errors[k],
      )
      expect(missing).toEqual([])
    })
  }
})
