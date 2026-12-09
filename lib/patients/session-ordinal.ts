// Posição da marcação no pacote ou plano ("Pacote N de M" na ficha).
import { appointmentOccupiesSale } from '@/lib/agenda/late-cancel'
import type { AppointmentStatus } from '@/lib/agenda/slots'

export type SessionAppointment = {
  id: string
  saleId: string | null
  status: AppointmentStatus
  /** Desmarcado fora do prazo: continua ocupando a sessão (1.34). */
  lateCancel?: boolean
  startsAt: string
  /** Desempate de mesmo horário, na mesma ordem usada pela agenda (public.session_numbers). */
  createdAt?: string
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * N de "Pacote N de M": a ordem (por data) entre as marcações da mesma venda, sem as desmarcadas
 * no prazo. Recebe TODAS as marcações da venda. Avulsa, desmarcada no prazo ou fora da lista: null.
 */
export function sessionOrdinal(list: readonly SessionAppointment[], id: string): number | null {
  const occupies = ({ status, lateCancel = false }: SessionAppointment) =>
    appointmentOccupiesSale({ status, lateCancel })
  const target = list.find((item) => item.id === id)
  if (!target || target.saleId === null || !occupies(target)) return null
  const ordered = list
    .filter((item) => item.saleId === target.saleId && occupies(item))
    .sort(
      (a, b) =>
        Date.parse(a.startsAt) - Date.parse(b.startsAt) ||
        compareText(a.createdAt ?? '', b.createdAt ?? '') ||
        compareText(a.id, b.id),
    )
  return ordered.findIndex((item) => item.id === id) + 1
}
