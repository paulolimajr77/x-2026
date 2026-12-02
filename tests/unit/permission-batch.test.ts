import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// `cache` do React só memoriza dentro de uma renderização do servidor. Aqui simula "uma
// requisição": memoriza até `newRequest()`.
const memos = vi.hoisted(() => [] as Array<() => void>)
vi.mock('react', async (original) => {
  const actual = await original<typeof import('react')>()
  return {
    ...actual,
    cache: <A extends unknown[], R>(fn: (...args: A) => R) => {
      let hit: { value: R } | null = null
      memos.push(() => {
        hit = null
      })
      return (...args: A): R => {
        hit ??= { value: fn(...args) }
        return hit.value
      }
    },
  }
})
const newRequest = () => memos.forEach((reset) => reset())

import {
  checkPermission,
  getMyPermissions,
  getPermissionLevel,
  setPermissionContextResolver,
  type PermissionRpcClient,
} from '@/lib/permissions/check'

const ORG = '0b000000-0000-4000-8000-000000000001'
type Call = { fn: string; args: Record<string, unknown> }

function fakeDb(rows: unknown, error: string | null = null) {
  const calls: Call[] = []
  const db: PermissionRpcClient = {
    rpc: async (fn, args) => {
      calls.push({ fn, args })
      return error ? { data: null, error: { message: error } } : { data: rows, error: null }
    },
  }
  return { db, calls }
}

beforeEach(newRequest)
afterEach(() => setPermissionContextResolver(null))

describe('permissões numa consulta só', () => {
  it('5 checagens na mesma requisição fazem 1 chamada my_permissions', async () => {
    const { db, calls } = fakeDb([
      { permission_key: 'agenda.view', scope: 'own', level: null },
      { permission_key: 'patients.view', scope: 'team', level: null },
    ])
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    const results = await Promise.all([
      checkPermission('agenda.view'),
      checkPermission('patients.view'),
      checkPermission('finance.view'),
      checkPermission('agenda.view'),
      checkPermission('sales.view'),
    ])
    expect(results.map((r) => r.allowed)).toEqual([true, true, false, true, false])
    expect(results[0]).toEqual({ allowed: true, scope: 'own' })
    expect(calls).toEqual([{ fn: 'my_permissions', args: { p_org: ORG } }])
  })

  it('outra requisição consulta de novo', async () => {
    const { db, calls } = fakeDb([])
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))
    await checkPermission('agenda.view')
    newRequest()
    await checkPermission('agenda.view')
    expect(calls).toHaveLength(2)
  })

  it('getPermissionLevel lê do mesmo mapa; sem a permissão é none', async () => {
    const { db, calls } = fakeDb([
      { permission_key: 'agenda.change_status', scope: 'own', level: 'via_record' },
      { permission_key: 'agenda.view', scope: 'own', level: null },
    ])
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))
    await checkPermission('agenda.view')
    await expect(getPermissionLevel('agenda.change_status')).resolves.toBe('via_record')
    expect(calls).toHaveLength(1)
  })

  it('getPermissionLevel sem a linha devolve none', async () => {
    const { db } = fakeDb([])
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))
    await expect(getPermissionLevel('agenda.change_status')).resolves.toBe('none')
  })

  it('sem clínica ativa: mapa vazio e nenhuma consulta', async () => {
    const { db, calls } = fakeDb([{ permission_key: 'agenda.view', scope: 'team', level: null }])
    setPermissionContextResolver(async () => ({ db, organizationId: null }))
    expect((await getMyPermissions()).size).toBe(0)
    expect(calls).toEqual([])
  })

  it('erro do banco vira exceção, nunca permissão', async () => {
    const { db } = fakeDb(null, 'boom')
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))
    await expect(getMyPermissions()).rejects.toThrow(/my_permissions/)
  })

  it('alcance ou nível inesperado vira exceção; chave desconhecida é ignorada', async () => {
    setPermissionContextResolver(async () => ({
      db: fakeDb([{ permission_key: 'agenda.view', scope: 'todos', level: null }]).db,
      organizationId: ORG,
    }))
    await expect(getMyPermissions()).rejects.toThrow(/alcance/)

    newRequest()
    setPermissionContextResolver(async () => ({
      db: fakeDb([{ permission_key: 'agenda.change_status', scope: 'own', level: 'god' }]).db,
      organizationId: ORG,
    }))
    await expect(getMyPermissions()).rejects.toThrow(/nível/)

    newRequest()
    setPermissionContextResolver(async () => ({
      db: fakeDb([{ permission_key: 'futuro.chave', scope: 'own', level: null }]).db,
      organizationId: ORG,
    }))
    expect((await getMyPermissions()).size).toBe(0)
  })
})
