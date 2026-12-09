import type { AppSupabaseClient } from '@/lib/supabase/types'
import type { SessionAppointment } from '@/lib/patients/session-ordinal'

export type SaleSessions = {
  /** Sessões de cada venda que a pessoa pode ler (id da venda -> quantidade). */
  quantities: Map<string, number>
  /** Todas as marcações do paciente ligadas a alguma venda. */
  sessions: SessionAppointment[]
}

// Para o "Pacote N de M" da aba Atendimentos. Sob RLS e filtrado pela clínica e pelo paciente:
// quem não pode ler vendas recebe o mapa vazio. Lê todas as marcações de venda do paciente, não só
// as da página, em quantas voltas o limite de linhas da API pedir.
export async function readSaleSessions(
  db: AppSupabaseClient,
  orgId: string,
  patientId: string,
): Promise<SaleSessions> {
  const sales = await db
    .from('sales')
    .select('id, quantity')
    .eq('organization_id', orgId)
    .eq('patient_id', patientId)
  if (sales.error) throw new Error(`Ficha: falha ao ler as vendas: ${sales.error.message}`)
  const quantities = new Map(
    ((sales.data ?? []) as { id: string; quantity: number }[]).map((s) => [s.id, s.quantity]),
  )
  const sessions: SessionAppointment[] = []
  while (quantities.size > 0) {
    const page = await db
      .from('appointments')
      .select('id, sale_id, status, late_cancel, starts_at, created_at', { count: 'exact' })
      .eq('organization_id', orgId)
      .eq('patient_id', patientId)
      .not('sale_id', 'is', null)
      .order('id')
      .range(sessions.length, sessions.length + 999)
    if (page.error) throw new Error(`Ficha: falha ao ler as sessões: ${page.error.message}`)
    const rows = (page.data ?? []) as {
      id: string
      sale_id: string
      status: SessionAppointment['status']
      late_cancel: boolean
      starts_at: string
      created_at: string
    }[]
    sessions.push(
      ...rows.map((a) => ({
        id: a.id,
        saleId: a.sale_id,
        status: a.status,
        lateCancel: a.late_cancel,
        startsAt: a.starts_at,
        createdAt: a.created_at,
      })),
    )
    if (rows.length === 0 || sessions.length >= (page.count ?? 0)) break
  }
  return { quantities, sessions }
}

export type RecordLinks = {
  origin: { key: string | null; name: string } | null
  insurance: string | null
  responsible: { id: string; name: string; relationship: string | null } | null
  dependents: { id: string; name: string }[]
}

// Origem, convênio, responsável e dependentes. Tudo lido sob RLS e filtrado pela clínica:
// quem a pessoa não pode ver simplesmente não aparece.
export async function readRecordLinks(
  db: AppSupabaseClient,
  orgId: string,
  patient: {
    id: string
    origin_channel_id: string | null
    insurance_id: string | null
    responsible_patient_id: string | null
    responsible_relationship: string | null
  },
): Promise<RecordLinks> {
  const none = Promise.resolve({ data: null, error: null })
  const [origin, insurance, responsible, dependents] = await Promise.all([
    patient.origin_channel_id
      ? db
          .from('lead_channels')
          .select('default_key, name')
          .eq('organization_id', orgId)
          .eq('id', patient.origin_channel_id)
          .maybeSingle()
      : none,
    patient.insurance_id
      ? db
          .from('insurances')
          .select('name')
          .eq('organization_id', orgId)
          .eq('id', patient.insurance_id)
          .maybeSingle()
      : none,
    patient.responsible_patient_id
      ? db
          .from('patients')
          .select('id, full_name')
          .eq('organization_id', orgId)
          .eq('id', patient.responsible_patient_id)
          .maybeSingle()
      : none,
    db
      .from('patients')
      .select('id, full_name')
      .eq('organization_id', orgId)
      .eq('responsible_patient_id', patient.id)
      .is('archived_at', null)
      .order('full_name')
      .limit(50),
  ])
  const error = origin.error ?? insurance.error ?? responsible.error ?? dependents.error
  if (error) throw new Error(`Ficha: falha ao ler os vínculos: ${error.message}`)
  const o = origin.data as { default_key: string | null; name: string } | null
  const r = responsible.data as { id: string; full_name: string } | null
  return {
    origin: o ? { key: o.default_key, name: o.name } : null,
    insurance: (insurance.data as { name: string } | null)?.name ?? null,
    responsible: r
      ? { id: r.id, name: r.full_name, relationship: patient.responsible_relationship }
      : null,
    dependents: ((dependents.data ?? []) as { id: string; full_name: string }[]).map((d) => ({
      id: d.id,
      name: d.full_name,
    })),
  }
}
