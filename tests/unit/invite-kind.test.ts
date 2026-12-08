// 1.32-D: o tipo de conta do convite vem do servidor (public.team_invite_kind, só service_role),
// nunca da resposta da API (team_check_invite só diz "ok").
import { describe, expect, it, vi } from 'vitest'
import { readInviteKind } from '@/lib/team/invite-kind'

const admin = (result: { data: unknown; error: { message: string } | null }) => ({
  rpc: vi.fn(async () => result),
})

describe('readInviteKind', () => {
  it('pergunta ao banco com a clínica e o e-mail', async () => {
    const client = admin({ data: 'existing_user', error: null })
    expect(await readInviteKind(client, 'org-1', 'a@b.pt')).toBe('existing_user')
    expect(client.rpc).toHaveBeenCalledWith('team_invite_kind', {
      p_org: 'org-1',
      p_email: 'a@b.pt',
    })
  })

  it('qualquer outra resposta vira convite de conta nova', async () => {
    expect(await readInviteKind(admin({ data: 'new_user', error: null }), 'o', 'e')).toBe(
      'new_user',
    )
    expect(await readInviteKind(admin({ data: 'ok', error: null }), 'o', 'e')).toBe('new_user')
  })

  it('erro do banco: nulo (a ação recusa, não adivinha)', async () => {
    expect(await readInviteKind(admin({ data: null, error: { message: 'x' } }), 'o', 'e')).toBe(
      null,
    )
  })
})
