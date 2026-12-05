// Perfis de acesso: a ação de servidor também recusa quem não é o administrador da clínica
// (o banco recusa de novo). Ter a antiga clinic_settings.roles_edit não basta.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteRole, saveRole } from '@/lib/roles/actions'
import { INITIAL_ROLE_STATE } from '@/lib/roles/schema'

const ORG = 'b0000000-0000-4000-8000-00000000000b'
const ID = 'c0000000-0000-4000-8000-00000000000c'

const db = vi.hoisted(() => ({
  admin: false,
  calls: [] as string[],
  saveError: null as { message: string; details: string } | null,
}))
vi.mock('@/lib/tenancy/active-org', () => ({
  getActiveOrg: async () => ({ id: 'b0000000-0000-4000-8000-00000000000b' }),
}))
vi.mock('@/lib/auth/guards', () => ({ checkPermission: async () => ({ allowed: true }) }))
vi.mock('@/lib/supabase/server', () => ({
  createAuditedServerClient: async () => ({
    rpc: async (fn: string) => {
      db.calls.push(fn)
      return {
        data: fn === 'is_clinic_admin' ? db.admin : null,
        error: fn === 'save_role' ? db.saveError : null,
      }
    },
  }),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`)
  },
}))

const form = () => {
  const data = new FormData()
  data.set('name', 'Recepção')
  data.set('grants', '[]')
  data.set('audience', 'administrative')
  return data
}

describe('só o administrador grava perfis', () => {
  beforeEach(() => {
    db.admin = false
    db.calls = []
    db.saveError = null
  })

  it('quem não é administrador é recusado antes de gravar', async () => {
    expect((await saveRole(ORG, null, INITIAL_ROLE_STATE, form())).error).toBe('forbidden')
    expect((await deleteRole(ORG, ID)).error).toBe('forbidden')
    expect(db.calls).toEqual(['is_clinic_admin', 'is_clinic_admin'])
  })

  it('"perfil em uso por outro tipo" volta com a contagem de pessoas', async () => {
    db.admin = true
    db.saveError = { message: 'role_audience_in_use', details: '2' }
    expect(await saveRole(ORG, ID, INITIAL_ROLE_STATE, form())).toEqual({
      error: 'audienceInUse',
      fieldErrors: {},
      count: 2,
    })
  })

  it('o administrador grava e exclui', async () => {
    db.admin = true
    await expect(saveRole(ORG, null, INITIAL_ROLE_STATE, form())).rejects.toThrow('done=saved')
    await expect(deleteRole(ORG, ID)).rejects.toThrow('done=deleted')
    expect(db.calls).toEqual(['is_clinic_admin', 'save_role', 'is_clinic_admin', 'delete_role'])
  })
})
