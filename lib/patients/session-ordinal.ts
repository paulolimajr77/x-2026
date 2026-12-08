// Posição da marcação no pacote ou plano ("Pacote N de M" na ficha).

export type SessionAppointment = {
  id: string
  saleId: string | null
  status: string
  startsAt: string
  /** Desempate de mesmo horário, na mesma ordem usada pela agenda (public.session_numbers). */
  createdAt?: string
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * N de "Pacote N de M": a ordem (por data) entre as marcações da mesma venda, sem as desmarcadas.
 * Recebe TODAS as marcações da venda. Avulsa, desmarcada ou fora da lista: null.
 */
export function sessionOrdinal(list: readonly SessionAppointment[], id: string): number | null {
  const target = list.find((item) => item.id === id)
  if (!target || target.saleId === null || target.status === 'cancelled') return null
  const ordered = list
    .filter((item) => item.saleId === target.saleId && item.status !== 'cancelled')
    .sort(
      (a, b) =>
        Date.parse(a.startsAt) - Date.parse(b.startsAt) ||
        compareText(a.createdAt ?? '', b.createdAt ?? '') ||
        compareText(a.id, b.id),
    )
  return ordered.findIndex((item) => item.id === id) + 1
}
