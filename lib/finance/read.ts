// Leituras do financeiro que precisam de cuidado. Recebe o cliente de quem chama (RLS).
import type { Member } from './authorship'

type Rpc = {
  rpc: (
    fn: 'finance_patient_labels',
    args: { p_org: string; p_ids: string[] },
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>
}

// O banco devolve no máximo 1000 linhas por resposta: os nomes são pedidos em lotes menores.
const BATCH = 200

/** Nomes dos pacientes que aparecem nos lançamentos (public.finance_patient_labels). */
export async function readPatientNames(
  db: Rpc,
  orgId: string,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(ids)]
  const names = new Map<string, string>()
  for (let i = 0; i < unique.length; i += BATCH) {
    const { data, error } = await db.rpc('finance_patient_labels', {
      p_org: orgId,
      p_ids: unique.slice(i, i + BATCH),
    })
    if (error) throw new Error(`Financeiro: falha ao ler os nomes dos pacientes: ${error.message}`)
    // Nome nulo = paciente fora do alcance de quem pede (1.32-J3): fica sem nome na tela.
    for (const p of (data ?? []) as { id: string; full_name: string | null }[])
      if (p.full_name !== null) names.set(p.id, p.full_name)
  }
  return names
}

type MemberRpc = {
  rpc: (
    fn: 'member_names',
    args: { p_org: string; p_user_ids: string[] },
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>
}

/** Nomes de quem criou ou recebeu lançamentos, inclusive ex-membros (public.member_names). */
export async function readMemberNames(
  db: MemberRpc,
  orgId: string,
  ids: readonly string[],
): Promise<Map<string, Member>> {
  const members = new Map<string, Member>()
  const unique = [...new Set(ids)]
  if (unique.length === 0) return members
  const { data, error } = await db.rpc('member_names', { p_org: orgId, p_user_ids: unique })
  if (error) throw new Error(`Financeiro: falha ao ler os nomes da equipe: ${error.message}`)
  for (const m of (data ?? []) as { user_id: string; name: string; active: boolean }[])
    members.set(m.user_id, { name: m.name, active: m.active })
  return members
}
