// Prazo para desmarcar ou remarcar sem perder a sessão (1.34). Quem decide é o banco; aqui vale a
// mesma regra, para o aviso da tela e para as contas feitas no app.
import type { AppSupabaseClient } from '@/lib/supabase/types'
import type { AppointmentStatus } from './slots'

const HOUR = 3_600_000
/** Marcação feita há tão pouco se desmarca sem perda (erro de digitação ao marcar). */
const GRACE_MS = 15 * 60_000

/** Mesma regra do gatilho app.appointments_late_cancel. `hoursLeft` arredonda para baixo. */
export function lateCancelPreview(
  startsAt: string,
  createdAt: string,
  now: string,
  deadlineHours: number,
): { late: boolean; hoursLeft: number } {
  const left = Date.parse(startsAt) - Date.parse(now)
  return {
    late:
      deadlineHours > 0 &&
      left < deadlineHours * HOUR &&
      Date.parse(now) - Date.parse(createdAt) > GRACE_MS,
    hoursLeft: Math.max(0, Math.floor(left / HOUR)),
  }
}

type Counted = { status: AppointmentStatus; lateCancel: boolean }

/** Espelho de app.appointment_uses_session: a sessão já foi gasta. */
export const appointmentUsesSession = ({ status, lateCancel }: Counted) =>
  status === 'done' || status === 'no_show' || (status === 'cancelled' && lateCancel)

/** Espelho de app.appointment_occupies_sale: ocupa uma sessão (ou vaga) da venda. */
export const appointmentOccupiesSale = ({ status, lateCancel }: Counted) =>
  status !== 'cancelled' || lateCancel

/** O prazo da clínica em horas; 24 sem linha em org_settings, como no banco. */
export async function loadCancelDeadlineHours(
  db: AppSupabaseClient,
  orgId: string,
): Promise<number> {
  const { data, error } = await db
    .from('org_settings')
    .select('cancel_deadline_hours')
    .eq('organization_id', orgId)
    .maybeSingle()
  if (error) throw new Error(`Prazo para desmarcar: falha ao ler: ${error.message}`)
  return data?.cancel_deadline_hours ?? 24
}
