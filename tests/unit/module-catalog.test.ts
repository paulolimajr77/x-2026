import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MODULES } from '@/lib/modules/catalog'

const MIGRATION = fileURLToPath(
  new URL('../../supabase/migrations/20261201000400_modules.sql', import.meta.url),
)

// Lê a lista do check (module_key in (...)) da migration.
function readKeysFromMigration(): string[] {
  const sql = readFileSync(MIGRATION, 'utf8')
  const m = /module_key text not null check \(module_key in \(([^)]*)\)/.exec(sql)
  expect(m, 'check de module_key na migration').not.toBeNull()
  return [...m![1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1])
}

describe('catálogo de módulos', () => {
  it('tem as mesmas chaves do check da migration', () => {
    expect([...MODULES].sort()).toEqual(readKeysFromMigration().sort())
  })

  it('tem 7 chaves, sem repetição, e inclui base', () => {
    expect(new Set(MODULES).size).toBe(7)
    expect(MODULES).toContain('base')
  })

  it('a função has_module da migration reconhece as mesmas chaves', () => {
    const sql = readFileSync(MIGRATION, 'utf8')
    const fn = sql.slice(sql.indexOf('create or replace function app.has_module'))
    const m = /p_key in \(([^)]*)\)/.exec(fn)
    expect(m).not.toBeNull()
    const keys = [...m![1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1])
    expect(keys.sort()).toEqual([...MODULES].sort())
  })
})
