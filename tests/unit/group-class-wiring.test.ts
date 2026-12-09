// 1.18: o erro novo do banco (group_requires_room) chega à pessoa com texto nos dois idiomas, e os
// textos da turma existem em pt-BR e pt-PT. Lê o código-fonte como o agenda-error-messages.test.ts.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const GROUP_KEYS = [
  'card',
  'cardUnlimited',
  'cardHint',
  'title',
  'summary',
  'spots',
  'spotsUnlimited',
  'students',
  'openStudent',
  'add',
  'addFull',
  'addProfessional',
  'addLoading',
  'markAll',
  'markAllNone',
  'markAllTitle',
  'markAllBody',
  'markAllConfirm',
  'markAllPartial',
  'markAllDone',
]

function at(messages: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>((node, key) => (node as Record<string, unknown>)?.[key], messages)
}

describe('erro group_requires_room', () => {
  for (const file of ['lib/agenda/action-helpers.ts', 'lib/sales/actions.ts']) {
    it(`${file} traduz group_requires_room para groupRequiresRoom`, () => {
      expect(readFileSync(file, 'utf8')).toContain("['group_requires_room', 'groupRequiresRoom']")
    })
  }

  for (const [name, messages] of [
    ['pt-BR', ptBR],
    ['pt-PT', ptPT],
  ] as const) {
    it(`${name}: texto no Agendar e na venda`, () => {
      expect(at(messages, 'agenda.schedule.errors.groupRequiresRoom')).toEqual(expect.any(String))
      expect(at(messages, 'sales.errors.groupRequiresRoom')).toEqual(expect.any(String))
    })
  }
})

describe('textos da turma (agenda.group)', () => {
  for (const [name, messages] of [
    ['pt-BR', ptBR],
    ['pt-PT', ptPT],
  ] as const) {
    it(`${name}: todas as chaves existem e não estão vazias`, () => {
      const missing = GROUP_KEYS.filter((key) => {
        const text = at(messages, `agenda.group.${key}`)
        return typeof text !== 'string' || text.trim() === ''
      })
      expect(missing).toEqual([])
    })
  }
})
