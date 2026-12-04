// Editar membro: os dados profissionais vão ANTES do perfil, para não se perder o que a pessoa
// digitou se a segunda chamada for recusada. Só o Administrador(a) edita (is_clinic_admin).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { updateMember } from '@/lib/team/actions'
import { INITIAL_TEAM_STATE } from '@/lib/team/schema'

const ORG = 'c0000000-0000-4000-8000-00000000000c'
const ID = 'd0000000-0000-4000-8000-00000000000d'

const h = vi.hoisted(() => ({
  calls: [] as { name: string; args: Record<string, unknown> }[],
  failing: '' as string,
}))
vi.mock('@/lib/tenancy/active-org', () => ({ getActiveOrg: async () => ({ id: ORG }) }))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === 'is_clinic_admin') return { data: true, error: null }
      h.calls.push({ name, args })
      return { error: h.failing === name ? { message: 'forbidden' } : null }
    },
  }),
}))
vi.mock('@/lib/supabase/admin', () => ({ createSupabaseAdminClient: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const save = (extra: Record<string, string> = {}) => {
  const data = new FormData()
  const values = { roleId: ID, collaboratorType: 'administrative', specialty: 'X', ...extra }
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return updateMember(ORG, ID, INITIAL_TEAM_STATE, data)
}

describe('editar membro', () => {
  beforeEach(() => {
    h.calls.length = 0
    h.failing = ''
  })

  it('grava os dados profissionais e depois o perfil', async () => {
    expect((await save()).status).toBe('saved')
    expect(h.calls.map((c) => c.name)).toEqual(['team_set_professional_info', 'team_update_member'])
  })

  it('sem o campo da cor no envio, a cor não é mexida', async () => {
    await save()
    expect(h.calls[0].args.p_agenda_color).toBeNull()
  })

  it('se os dados profissionais forem recusados, o perfil não é trocado', async () => {
    h.failing = 'team_set_professional_info'
    expect((await save()).status).toBe('error')
    expect(h.calls.map((c) => c.name)).toEqual(['team_set_professional_info'])
  })
})
