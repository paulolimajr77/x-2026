import { afterEach, describe, expect, it } from 'vitest'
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

function fakeClient(answers: Record<string, unknown>, error: string | null = null) {
  const calls: Call[] = []
  const db: PermissionRpcClient = {
    rpc: async (fn, args) => {
      calls.push({ fn, args })
      return error
        ? { data: null, error: { message: error } }
        : { data: answers[fn] ?? null, error: null }
    },
  }
  return { db, calls }
}

afterEach(() => setPermissionContextResolver(null))

describe('requirePermission', () => {
  it('com permissão devolve o alcance e consulta a clínica ativa', async () => {
    const { db, calls } = fakeClient({ has_permission: true, permission_scope: 'own' })
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    await expect(requirePermission('agenda.view')).resolves.toEqual({ scope: 'own' })
    expect(calls).toEqual([
      { fn: 'has_permission', args: { p_org: ORG, p_key: 'agenda.view' } },
      { fn: 'permission_scope', args: { p_org: ORG, p_key: 'agenda.view' } },
    ])
  })

  it('sem permissão, em página: notFound()', async () => {
    const { db } = fakeClient({ has_permission: false })
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    await expect(requirePermission('finance.view')).rejects.toMatchObject({
      digest: expect.stringContaining('404'),
    })
  })

  it('sem permissão, em rota: PermissionDeniedError com status 403', async () => {
    const { db } = fakeClient({ has_permission: false })
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    const err = await requirePermission('finance.view', { onDenied: 'forbidden' }).catch(
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(PermissionDeniedError)
    expect((err as PermissionDeniedError).status).toBe(403)
    expect((err as PermissionDeniedError).toResponse().status).toBe(403)
  })

  it('sem clínica ativa: nega (falha fechada) e não consulta o banco', async () => {
    const { db, calls } = fakeClient({ has_permission: true, permission_scope: 'team' })
    setPermissionContextResolver(async () => ({ db, organizationId: null }))

    await expect(checkPermission('agenda.view')).resolves.toEqual({
      allowed: false,
      scope: null,
    })
    expect(calls).toEqual([])
  })

  it('erro do banco vira exceção (nunca permissão)', async () => {
    const { db } = fakeClient({}, 'boom')
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    await expect(checkPermission('agenda.view')).rejects.toThrow(/has_permission/)
  })

  it('resposta que não é booleano true conta como negado', async () => {
    const { db } = fakeClient({ has_permission: 'true' })
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    await expect(checkPermission('agenda.view')).resolves.toEqual({
      allowed: false,
      scope: null,
    })
  })

  it('alcance inesperado do banco vira exceção', async () => {
    const { db } = fakeClient({ has_permission: true, permission_scope: 'everyone' })
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    await expect(checkPermission('agenda.view')).rejects.toThrow(/alcance/)
  })

  it('sem resolvedor configurado: erro de configuração', async () => {
    await expect(checkPermission('agenda.view')).rejects.toThrow(/resolvedor/)
  })
})

describe('getPermissionLevel', () => {
  it('devolve o nível do banco', async () => {
    const { db, calls } = fakeClient({ permission_level: 'via_record' })
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    await expect(getPermissionLevel('agenda.change_status')).resolves.toBe('via_record')
    expect(calls).toEqual([
      { fn: 'permission_level', args: { p_org: ORG, p_key: 'agenda.change_status' } },
    ])
  })

  it('sem permissão (nulo) devolve none', async () => {
    const { db } = fakeClient({ permission_level: null })
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    await expect(getPermissionLevel('agenda.change_status')).resolves.toBe('none')
  })

  it('nível fora da lista vira exceção', async () => {
    const { db } = fakeClient({ permission_level: 'god' })
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    await expect(getPermissionLevel('agenda.change_status')).rejects.toThrow(/nível/)
  })
})
