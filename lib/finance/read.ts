// Leituras do financeiro que precisam de cuidado. Recebe o cliente de quem chama (RLS).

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
    for (const p of (data ?? []) as { id: string; full_name: string }[])
      names.set(p.id, p.full_name)
  }
  return names
}
