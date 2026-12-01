import { afterEach, describe, expect, it } from 'vitest'
import { setPermissionContextResolver, type PermissionRpcClient } from '@/lib/permissions/check'
import { hasModule, requireModule } from '@/lib/modules/check'

const ORG = '0b000000-0000-4000-8000-000000000001'

function fakeClient(data: unknown, error: string | null = null) {
  const calls: { fn: string; args: Record<string, unknown> }[] = []
  const db: PermissionRpcClient = {
    rpc: async (fn, args) => {
      calls.push({ fn, args })
      return error ? { data: null, error: { message: error } } : { data, error: null }
    },
  }
  return { db, calls }
}

afterEach(() => setPermissionContextResolver(null))

describe('requireModule', () => {
  it('com o módulo: passa e consulta has_module na clínica ativa', async () => {
    const { db, calls } = fakeClient(true)
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    await expect(requireModule('ai_agent')).resolves.toBeUndefined()
    expect(calls).toEqual([{ fn: 'has_module', args: { p_org: ORG, p_key: 'ai_agent' } }])
  })

  it('sem o módulo: notFound()', async () => {
    const { db } = fakeClient(false)
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    await expect(requireModule('ai_agent')).rejects.toMatchObject({
      digest: expect.stringContaining('404'),
    })
  })

  it('sem clínica ativa: notFound() e não consulta o banco', async () => {
    const { db, calls } = fakeClient(true)
    setPermissionContextResolver(async () => ({ db, organizationId: null }))

    await expect(requireModule('base')).rejects.toMatchObject({
      digest: expect.stringContaining('404'),
    })
    expect(calls).toEqual([])
  })

  it('resposta que não é true estrito (nulo, texto) conta como negado', async () => {
    for (const answer of [null, 'true', 1, undefined]) {
      const { db } = fakeClient(answer)
      setPermissionContextResolver(async () => ({ db, organizationId: ORG }))
      await expect(requireModule('web_chat')).rejects.toMatchObject({
        digest: expect.stringContaining('404'),
      })
    }
  })

  it('erro do banco vira exceção (nunca módulo liberado)', async () => {
    const { db } = fakeClient(null, 'boom')
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))

    await expect(requireModule('ai_agent')).rejects.toThrow(/has_module/)
  })

  it('sem resolvedor configurado: erro de configuração', async () => {
    await expect(requireModule('ai_agent')).rejects.toThrow(/resolvedor/)
  })
})

describe('hasModule', () => {
  it('devolve true só quando o banco responde true', async () => {
    const { db } = fakeClient(true)
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))
    await expect(hasModule('ai_records')).resolves.toBe(true)
  })

  it('falso quando o banco responde false', async () => {
    const { db } = fakeClient(false)
    setPermissionContextResolver(async () => ({ db, organizationId: ORG }))
    await expect(hasModule('ai_records')).resolves.toBe(false)
  })
})
