// 1.32-D: que link o convite manda (entrada para conta confirmada, convite para conta nova). A
// resposta vem de public.team_invite_kind, que só o servidor (service_role) executa: a API não
// revela mais se um e-mail tem conta. Erro do banco devolve nulo e a ação recusa.
export type InviteKind = 'new_user' | 'existing_user'

type Rpc = {
  rpc: (
    fn: 'team_invite_kind',
    args: { p_org: string; p_email: string },
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>
}

export async function readInviteKind(
  admin: Rpc,
  orgId: string,
  email: string,
): Promise<InviteKind | null> {
  const { data, error } = await admin.rpc('team_invite_kind', { p_org: orgId, p_email: email })
  if (error) return null
  return data === 'existing_user' ? 'existing_user' : 'new_user'
}
