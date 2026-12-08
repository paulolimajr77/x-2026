// Quem faz o serviço (tarefa 1.10d). Puro. Desde a 1.33 parte 2 não há preço por profissional: o
// preço é o do serviço. A mesma regra vale no banco (public.service_professionals): lista vazia =
// todos fazem.

export type ServiceProfessionalRows = {
  professionals: readonly { userId: string }[]
}

/** Quem pode atender o serviço, dentre os candidatos (na ordem deles). Lista vazia = todos. */
export function professionalsForService(
  rows: ServiceProfessionalRows,
  candidates: readonly string[],
): string[] {
  if (rows.professionals.length === 0) return [...candidates]
  const listed = new Set(rows.professionals.map((p) => p.userId))
  return candidates.filter((id) => listed.has(id))
}
