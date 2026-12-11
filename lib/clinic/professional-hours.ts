// Horário de atendimento de cada profissional (1.45), lado de leitura. A clínica vem da página;
// a RLS deixa ler só a própria clínica. Quem tem linha em professional_schedules tem horário próprio
// ligado (mesmo com zero períodos: não atende em dia nenhum).
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { trimTime } from './hours'

export type ProfessionalPeriodView = { weekday: number; opens: string; closes: string }

/** user_id -> períodos. Chave ausente = horário próprio desligado (segue o da clínica). */
export type ProfessionalHoursByUser = Record<string, ProfessionalPeriodView[]>

export async function loadProfessionalHours(
  db: AppSupabaseClient,
  orgId: string,
): Promise<ProfessionalHoursByUser> {
  const [schedules, periods] = await Promise.all([
    db.from('professional_schedules').select('user_id').eq('organization_id', orgId),
    db
      .from('professional_hours')
      .select('user_id, weekday, opens_at, closes_at')
      .eq('organization_id', orgId)
      .order('opens_at', { ascending: true }),
  ])
  if (schedules.error) throw new Error(`Equipe: falha ao ler horários: ${schedules.error.message}`)
  if (periods.error) throw new Error(`Equipe: falha ao ler períodos: ${periods.error.message}`)
  const byUser: ProfessionalHoursByUser = {}
  for (const { user_id } of schedules.data) byUser[user_id] = []
  for (const p of periods.data) {
    byUser[p.user_id]?.push({
      weekday: p.weekday,
      opens: trimTime(p.opens_at),
      closes: trimTime(p.closes_at),
    })
  }
  return byUser
}
