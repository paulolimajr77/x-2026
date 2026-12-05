import type { SupabaseClient } from '@supabase/supabase-js'

export type RecordLinks = {
  origin: { key: string | null; name: string } | null
  insurance: string | null
  responsible: { id: string; name: string; relationship: string | null } | null
  dependents: { id: string; name: string }[]
}

// Origem, convênio, responsável e dependentes. Tudo lido sob RLS e filtrado pela clínica:
// quem a pessoa não pode ver simplesmente não aparece.
export async function readRecordLinks(
  db: SupabaseClient,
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
