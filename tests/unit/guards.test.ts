import { describe, expect, it, vi } from 'vitest'

// Cliente da sessão e clínica ativa simulados: o teste confere que importar
// lib/auth/guards já registra o resolvedor (sem configuração manual de quem chama).
const ORG = '0b000000-0000-4000-8000-000000000002'
const rpc = vi.fn(async (fn: string) => ({
  data:
    fn === 'my_permissions'
      ? [{ permission_key: 'agenda.view', scope: 'team', level: null }]
      : fn === 'has_module'
        ? true
        : null,
  error: null,
}))
const getActiveOrg = vi.fn(async () => ({ id: ORG }) as { id: string } | null)

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ rpc }),
}))
vi.mock('@/lib/tenancy/active-org', () => ({
  getActiveOrg: () => getActiveOrg(),
  getUserOrgs: async () => [],
}))

describe('lib/auth/guards (bootstrap do resolvedor)', () => {
  it('requirePermission e requireModule usam a clínica ativa sem configuração manual', async () => {
    const { requirePermission, hasModule } = await import('@/lib/auth/guards')

    await expect(requirePermission('agenda.view')).resolves.toEqual({ scope: 'team' })
    await expect(hasModule('web_chat')).resolves.toBe(true)
    expect(rpc).toHaveBeenCalledWith('my_permissions', { p_org: ORG })
    expect(rpc).toHaveBeenCalledWith('has_module', { p_org: ORG, p_key: 'web_chat' })
  })

  it('sem clínica ativa: nega sem consultar o banco', async () => {
    const { checkPermission } = await import('@/lib/auth/guards')
    getActiveOrg.mockResolvedValueOnce(null)
    rpc.mockClear()

    await expect(checkPermission('agenda.view')).resolves.toEqual({ allowed: false, scope: null })
    expect(rpc).not.toHaveBeenCalled()
  })
})
