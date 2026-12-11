// Autoria (tarefa 1.46): quem criou um registro e quem é o responsável padrão de uma marcação.
export type Authorship = { byName: string; at: string }

/** Nulo quando falta autor, data ou o nome do autor não é conhecido. */
export function authorshipOf(
  createdBy: string | null,
  createdAt: string | null,
  names: ReadonlyMap<string, { name: string }>,
): Authorship | null {
  if (!createdBy || !createdAt) return null
  const author = names.get(createdBy)
  return author ? { byName: author.name, at: createdAt } : null
}

/** Com venda ligada, o responsável da venda; senão o pedido, ou quem está logado. */
export function defaultSalesOwner(input: {
  hasSale: boolean
  saleOwnerId: string | null
  requested: string | null
  currentUserId: string | null
}): string | null {
  if (input.hasSale) return input.saleOwnerId
  return input.requested ?? input.currentUserId
}
