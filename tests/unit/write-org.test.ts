// Ponto único do servidor: a clínica para gravar só sai daqui, e só se a tela de onde veio o
// envio for da mesma clínica ativa.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getOrgForWrite } from '@/lib/tenancy/write-org'

const A = 'a0000000-0000-4000-8000-00000000000a'
const B = 'b0000000-0000-4000-8000-00000000000b'
const active = vi.hoisted(() => ({ org: null as { id: string } | null }))
vi.mock('@/lib/tenancy/active-org', () => ({ getActiveOrg: async () => active.org }))

beforeEach(() => {
  active.org = { id: B }
})

describe('getOrgForWrite', () => {
  it('devolve a clínica ativa quando a tela é dela', async () => {
    expect(await getOrgForWrite(B)).toEqual({ org: { id: B }, refusal: null })
  })

  it.each([
    ['outra clínica', A],
    ['ausente', undefined],
    ['vazio', ''],
    ['nulo', null],
    ['lista com a clínica certa', [B]],
    ['objeto', { id: B }],
    ['com espaço', ` ${B}`],
  ])('recusa (%s), sem devolver clínica nenhuma', async (_, sent) => {
    expect(await getOrgForWrite(sent)).toEqual({ org: null, refusal: 'clinicChanged' })
  })

  it('sem clínica ativa: sem permissão', async () => {
    active.org = null
    expect(await getOrgForWrite(B)).toEqual({ org: null, refusal: 'forbidden' })
  })
})
