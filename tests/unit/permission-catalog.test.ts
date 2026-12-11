import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'
import { PERMISSION_AREAS, PERMISSIONS, type PermissionKey } from '@/lib/permissions/catalog'

const MIGRATION = fileURLToPath(
  new URL('../../supabase/migrations/20261201000300_permissions.sql', import.meta.url),
)

type CatalogRow = {
  key: string
  area: string
  labelKey: string
  dependsOn: string[]
  restricted: boolean
  hasScope: boolean
  levels: string[] | null
}

const MIGRATIONS = fileURLToPath(new URL('../../supabase/migrations/', import.meta.url))

// Chaves que uma migration posterior passou a ter alcance.
const scopedLater = (): Set<string> =>
  new Set(
    readdirSync(MIGRATIONS)
      .filter((name) => name.endsWith('.sql'))
      .flatMap((name) => [
        ...readFileSync(MIGRATIONS + name, 'utf8').matchAll(
          /^update public\.permission_catalog set has_scope = true where key = '([a-z_.]+)';/gm,
        ),
      ])
      .map((m) => m[1]),
  )

// Dependências que uma migration posterior mudou (1.43: sales.create passa a exigir sales.finance_view):
// `update public.permission_catalog set depends_on = '{...}' where key = '...';`
const dependsLater = (): Map<string, string[]> =>
  new Map(
    readdirSync(MIGRATIONS)
      .filter((name) => name.endsWith('.sql'))
      .sort()
      .flatMap((name) => [
        ...readFileSync(MIGRATIONS + name, 'utf8').matchAll(
          /^update public\.permission_catalog set depends_on = '(\{[a-z_.,]*\})'\s+where key = '([a-z_.]+)';/gm,
        ),
      ])
      .map((m): [string, string[]] => [m[2], parseArray(m[1])]),
  )

const parseArray = (literal: string): string[] =>
  literal === '{}' ? [] : literal.replace(/^\{|\}$/g, '').split(',')

// Extrai as linhas do `insert into public.permission_catalog ... values` da migration.
// Uma linha por permissão: ('chave', 'area', 'label', '{deps}', restricted, has_scope, levels, sort)
// Blocos `insert into public.permission_catalog` de todas as migrations: o da 0.5 e os das
// permissões criadas depois (ex.: sales.change_professional, 1.10d).
function catalogInsertBlocks(): string {
  const first = readFileSync(MIGRATION, 'utf8')
  expect(
    first.indexOf('insert into public.permission_catalog'),
    'insert do catálogo na migration',
  ).toBeGreaterThan(-1)
  return readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .flatMap((name) => {
      const sql = readFileSync(MIGRATIONS + name, 'utf8')
      const blocks: string[] = []
      let at = sql.indexOf('insert into public.permission_catalog')
      while (at > -1) {
        blocks.push(sql.slice(at, sql.indexOf(';', at)))
        at = sql.indexOf('insert into public.permission_catalog', at + 1)
      }
      return blocks
    })
    .join('\n')
}

// Chaves que uma migration posterior tirou do catálogo (1.33 parte 2):
// `delete from public.permission_catalog where key = '...'` ou `where key in ('...', '...')`.
const removedLater = (): Set<string> =>
  new Set(
    readdirSync(MIGRATIONS)
      .filter((name) => name.endsWith('.sql'))
      .flatMap((name) => [
        ...readFileSync(MIGRATIONS + name, 'utf8').matchAll(
          /^delete\s+from\s+public\.permission_catalog\s+where\s+key\s*(?:=\s*|in\s*\()([^;]*);/gm,
        ),
      ])
      .flatMap((m) => [...m[1].matchAll(/'([a-z_.]+)'/g)].map((k) => k[1])),
  )

function readCatalogFromMigration(): CatalogRow[] {
  const block = catalogInsertBlocks()
  const removed = removedLater()
  const row =
    /\('([a-z_]+\.[a-z_]+)',\s*'([a-z_]+)',\s*'([a-z_.]+)',\s*'(\{[a-z_.,]*\})',\s*(true|false),\s*(true|false),\s*(null|'\{[a-z_,]*\}'),\s*\d+\)/g
  const later = scopedLater()
  const depsLater = dependsLater()
  return [...block.matchAll(row)]
    .filter((m) => !removed.has(m[1]))
    .map((m) => ({
      key: m[1],
      area: m[2],
      labelKey: m[3],
      dependsOn: depsLater.get(m[1]) ?? parseArray(m[4]),
      restricted: m[5] === 'true',
      hasScope: m[6] === 'true' || later.has(m[1]),
      levels: m[7] === 'null' ? null : parseArray(m[7].slice(1, -1)),
    }))
}

const lookup = (messages: object, path: string): unknown =>
  path
    .split('.')
    .reduce<unknown>(
      (node, part) =>
        node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined,
      messages,
    )

describe('catálogo de permissões', () => {
  const rows = readCatalogFromMigration()

  it('a migration lista as mesmas chaves de PERMISSIONS, sem faltar nem sobrar', () => {
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.map((r) => r.key).sort()).toEqual(Object.keys(PERMISSIONS).sort())
  })

  it('não repete chave na migration', () => {
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length)
  })

  it('tem 12 áreas distintas, as mesmas de PERMISSION_AREAS', () => {
    const areas = new Set(rows.map((r) => r.area))
    expect(areas.size).toBe(12)
    expect([...areas].sort()).toEqual([...PERMISSION_AREAS].sort())
  })

  it('área, dependências, restrição, alcance e níveis batem com a migration', () => {
    for (const r of rows) {
      const p = PERMISSIONS[r.key as PermissionKey]
      expect({ key: r.key, area: p.area }).toEqual({ key: r.key, area: r.area })
      expect({ key: r.key, deps: [...p.dependsOn] }).toEqual({ key: r.key, deps: r.dependsOn })
      expect({ key: r.key, restricted: p.restricted }).toEqual({
        key: r.key,
        restricted: r.restricted,
      })
      expect({ key: r.key, scoped: p.hasScope }).toEqual({ key: r.key, scoped: r.hasScope })
      expect({ key: r.key, levels: p.levels ? [...p.levels] : null }).toEqual({
        key: r.key,
        levels: r.levels,
      })
    }
  })

  it('label_key é permissions.<chave>', () => {
    for (const r of rows) expect(r.labelKey).toBe(`permissions.${r.key}`)
  })

  it('todo label_key existe nos dois arquivos de mensagens', () => {
    for (const r of rows) {
      expect(typeof lookup(ptBR, r.labelKey), `${r.labelKey} em pt-BR`).toBe('string')
      expect(typeof lookup(ptPT, r.labelKey), `${r.labelKey} em pt-PT`).toBe('string')
    }
  })

  it('toda área tem nome nos dois arquivos de mensagens', () => {
    for (const area of PERMISSION_AREAS) {
      expect(typeof lookup(ptBR, `permissionAreas.${area}`), `${area} em pt-BR`).toBe('string')
      expect(typeof lookup(ptPT, `permissionAreas.${area}`), `${area} em pt-PT`).toBe('string')
    }
  })

  it('inclui as chaves exigidas pelo desenho', () => {
    expect(PERMISSIONS['system.audit_view'].restricted).toBe(true)
    expect(PERMISSIONS['files.view_usage'].area).toBe('files')
    expect(PERMISSIONS['agenda.change_status'].levels).toEqual(['none', 'via_record', 'free'])
    expect(PERMISSIONS['patients.finance_edit'].dependsOn).toEqual(['patients.finance_view'])
    expect(PERMISSIONS['patients.view'].hasScope).toBe(true)
  })

  it('1.33 parte 2: "Trocar o profissional de um pacote" não existe mais', () => {
    expect(Object.keys(PERMISSIONS)).not.toContain('sales.change_professional')
    for (const messages of [ptBR, ptPT]) {
      expect(lookup(messages, 'permissions.sales.change_professional')).toBeUndefined()
    }
  })
})
