import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// `cache` do React só memoriza dentro de uma renderização do servidor; aqui cada teste é
// uma requisição nova.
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

import {
  PermissionDeniedError,
  checkPermission,
  getPermissionLevel,
  requirePermission,
  setPermissionContextResolver,
  type PermissionRpcClient,
} from '@/lib/permissions/check'

const ORG = '0b000000-0000-4000-8000-000000000001'

type Call = { fn: string; args: Record<string, unknown> }
type Row = { permission_key: string; scope: string; level: string | null }

function fakeClient(rows: Row[], error: string | null = null) {
  const calls: Call[] = []
  const db: PermissionRpcClient = {
    rpc: async (fn, args) => {
      calls.push({ fn, args })
      return error ? { data: null, error: { message: error } } : { data: rows, error: null }
    },
  }
  return { db, calls }
}

beforeEach(() => memos.forEach((reset) => reset()))
afterEach(() => setPermissionContextResolver(null))

describe('requirePermission', () => {
  it('com permissão devolve o alcance e consulta a clínica ativa', async () => {
    const { db, calls } = fakeClient([{ permission_key: 'agenda.view', scope: 'own', level: null }])
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    await expect(requirePermission('agenda.view')).resolves.toEqual({ scope: 'own' })
    expect(calls).toEqual([{ fn: 'my_permissions', args: { p_org: ORG } }])
  })

  it('sem permissão, em página: notFound()', async () => {
    const { db } = fakeClient([])
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    await expect(requirePermission('finance.view')).rejects.toMatchObject({
      digest: expect.stringContaining('404'),
    })
  })

  it('sem permissão, em rota: PermissionDeniedError com status 403', async () => {
    const { db } = fakeClient([])
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    const err = await requirePermission('finance.view', { onDenied: 'forbidden' }).catch(
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(PermissionDeniedError)
    expect((err as PermissionDeniedError).status).toBe(403)
    expect((err as PermissionDeniedError).toResponse().status).toBe(403)
  })

  it('sem clínica ativa: nega (falha fechada) e não consulta o banco', async () => {
    const { db, calls } = fakeClient([
      { permission_key: 'agenda.view', scope: 'team', level: null },
    ])
    setPermissionContextResolver(async () => ({ db, organizationId: null }))

    await expect(checkPermission('agenda.view')).resolves.toEqual({
      allowed: false,
      scope: null,
    })
    expect(calls).toEqual([])
  })

  it('erro do banco vira exceção (nunca permissão)', async () => {
    const { db } = fakeClient([], 'boom')
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    await expect(checkPermission('agenda.view')).rejects.toThrow(/my_permissions/)
  })

  it('alcance inesperado do banco vira exceção', async () => {
    const { db } = fakeClient([{ permission_key: 'agenda.view', scope: 'everyone', level: null }])
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    await expect(checkPermission('agenda.view')).rejects.toThrow(/alcance/)
  })

  it('sem resolvedor configurado: erro de configuração', async () => {
    await expect(checkPermission('agenda.view')).rejects.toThrow(/resolvedor/)
  })
})

describe('getPermissionLevel', () => {
  it('devolve o nível do banco', async () => {
    const { db, calls } = fakeClient([
      { permission_key: 'agenda.change_status', scope: 'own', level: 'via_record' },
    ])
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    await expect(getPermissionLevel('agenda.change_status')).resolves.toBe('via_record')
    expect(calls).toEqual([{ fn: 'my_permissions', args: { p_org: ORG } }])
  })

  it('sem permissão devolve none', async () => {
    const { db } = fakeClient([])
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    await expect(getPermissionLevel('agenda.change_status')).resolves.toBe('none')
  })

  it('nível fora da lista vira exceção', async () => {
    const { db } = fakeClient([
      { permission_key: 'agenda.change_status', scope: 'own', level: 'god' },
    ])
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    await expect(getPermissionLevel('agenda.change_status')).rejects.toThrow(/nível/)
  })

  it('chave sem níveis é erro de uso', async () => {
    const { db } = fakeClient([])
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    await expect(getPermissionLevel('agenda.view')).rejects.toThrow(/níveis/)
  })
})
