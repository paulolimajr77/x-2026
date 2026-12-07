// Números do topo do painel da venda (tarefa 1.29): recebido, falta receber e a próxima parcela
// pendente (a de vencimento mais antigo), que o botão "Registrar <valor>" recebe. Função pura:
// a situação da venda (Paga / Em aberto / Cancelada) vem do banco (app.sale_payment_status).

export type NumbersInstallment = {
  entryId: string
  state: 'paid' | 'overdue' | 'upcoming'
  /** Nulo para quem não tem `sales.finance_view`. */
  amountCents: number | null
  dueDate: string | null
}

export type SaleNumbers = {
  receivedCents: number | null
  openCents: number | null
  next: { entryId: string; amountCents: number } | null
}

export function saleNumbers(
  sale: { cancelled: boolean },
  installments: NumbersInstallment[],
): SaleNumbers {
  // Sem ver valores, o banco manda os valores nulos: nada de dinheiro na tela.
  if (installments.some((i) => i.amountCents === null)) {
    return { receivedCents: null, openCents: null, next: null }
  }
  const receivedCents = installments
    .filter((i) => i.state === 'paid')
    .reduce((sum, i) => sum + (i.amountCents ?? 0), 0)
  if (sale.cancelled) return { receivedCents, openCents: 0, next: null }

  const open = installments
    .filter((i) => i.state !== 'paid')
    .sort(
      (a, b) =>
        (a.dueDate ?? '9999-12-31').localeCompare(b.dueDate ?? '9999-12-31') ||
        a.entryId.localeCompare(b.entryId),
    )
  const openCents = open.reduce((sum, i) => sum + (i.amountCents ?? 0), 0)
  const first = open[0]
  return {
    receivedCents,
    openCents,
    next: first ? { entryId: first.entryId, amountCents: first.amountCents ?? 0 } : null,
  }
}
