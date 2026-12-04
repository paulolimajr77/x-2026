// Menu "…" de um lançamento financeiro. Módulo puro: só decide quais itens aparecem.
// Item sem permissão ou sem o dado necessário simplesmente some; nada aparece desabilitado.
import { dueLabel } from '@/lib/finance/due-label'

export type MenuItem =
  | 'markPaid'
  | 'edit'
  | 'chargeWhatsApp'
  | 'viewPatient'
  | 'viewSale'
  | 'delete'
  | 'receipt'
  | 'reopen'

export type MenuEntry = {
  kind: 'income' | 'expense'
  status: 'pending' | 'paid'
  dueDate: string // 'YYYY-MM-DD'
  patientId: string | null
  saleId: string | null
  hasPhone?: boolean // undefined = ainda não sabemos (mostra); false = sem telefone (esconde)
}

export type MenuPermissions = {
  edit: boolean
  delete: boolean
  viewPatient: boolean
  viewSale: boolean
  receipt: boolean
}

/**
 * Itens do menu, na ordem fixa de cada situação. A ordem faz parte do contrato da tela.
 * O selo de vencimento é sempre calculado, então data inválida em `dueDate` ou `todayISO`
 * sobe como `invalid_date` mesmo quando o lançamento já está pago.
 */
export function entryMenu(entry: MenuEntry, can: MenuPermissions, todayISO: string): MenuItem[] {
  const overdue = dueLabel(entry.dueDate, todayISO).kind === 'overdue'
  const items: MenuItem[] = []

  const viewPatient = entry.patientId !== null && can.viewPatient
  const viewSale = entry.saleId !== null && can.viewSale

  if (entry.status === 'pending') {
    if (can.edit) items.push('markPaid')
    if (can.edit) items.push('edit')
    if (
      entry.kind === 'income' &&
      overdue &&
      entry.patientId !== null &&
      entry.hasPhone !== false
    ) {
      items.push('chargeWhatsApp')
    }
    if (entry.kind === 'income') {
      if (viewPatient) items.push('viewPatient')
      if (viewSale) items.push('viewSale')
    }
    if (can.delete) items.push('delete')
    return items
  }

  // Pago: receita abre com o recibo, as duas naturezas seguem com reabrir.
  if (entry.kind === 'income' && entry.patientId !== null && can.receipt) items.push('receipt')
  if (can.edit) items.push('reopen')
  if (can.edit) items.push('edit')
  if (entry.kind === 'income') {
    if (viewPatient) items.push('viewPatient')
    if (viewSale) items.push('viewSale')
  }
  if (can.delete) items.push('delete')
  return items
}
