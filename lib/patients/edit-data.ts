import type { AppSupabaseClient } from '@/lib/supabase/types'
import type { PatientEdit } from '@/components/patients/patient-form'
import type { Insurance, LeadChannel, PatientLabel } from './schema'

// Colunas do formulário de edição. O documento do paciente e o da faturação ficam DE FORA.
const COLUMNS =
  'full_name, preferred_name, phone_e164, chief_complaint, uses_social_name, birth_date, gender, occupation, email, postal_code, state, city, district, street, street_number, complement, billing_kind, billing_name, billing_email, billing_phone_e164, billing_birth_date, emergency_name, emergency_phone_e164, origin_channel_id, referred_by_patient_id, insurance_id, insurance_number, responsible_patient_id, responsible_relationship, guardian_consent_at, updated_at'

export async function readPatientEdit(
  db: AppSupabaseClient,
  orgId: string,
  id: string,
  hiddenLabel: string,
) {
  const [patient, channels, insurances] = await Promise.all([
    db.from('patients').select(COLUMNS).eq('organization_id', orgId).eq('id', id).single(),
    db
      .from('lead_channels')
      .select('id, name, default_key, archived_at')
      .eq('organization_id', orgId)
      .order('name'),
    db.from('insurances').select('id, name, active').eq('organization_id', orgId).order('name'),
  ])
  const error = patient.error ?? channels.error ?? insurances.error
  if (error) throw new Error(`Ficha: falha ao ler a edição: ${error.message}`)
  const row = patient.data
  // .single() sem erro sempre traz a linha; o if só estreita o tipo.
  if (!row) throw new Error('Ficha: falha ao ler a edição: sem linha')

  const values: Record<string, string> = {}
  for (const [name, value] of Object.entries(row)) {
    if (name !== 'guardian_consent_at' && typeof value === 'string')
      values[name.replace(/_e164$/, '')] = value
  }

  // Responsável e indicador: quem a regra de acesso esconde vira um rótulo neutro com o MESMO id,
  // para a gravação preservar o vínculo.
  const label = async (otherId: unknown): Promise<PatientLabel | null> => {
    if (typeof otherId !== 'string') return null
    const found = await db
      .from('patients')
      .select('id, full_name, preferred_name, phone_e164')
      .eq('organization_id', orgId)
      .eq('id', otherId)
      .maybeSingle()
    if (found.error) throw new Error(`Ficha: falha ao ler o vínculo: ${found.error.message}`)
    if (!found.data) {
      return { id: otherId, full_name: hiddenLabel, preferred_name: null, phone_last4: null }
    }
    const { phone_e164, ...rest } = found.data
    return {
      ...rest,
      phone_last4: phone_e164 ? String(phone_e164).slice(-4) : null,
    } as PatientLabel
  }

  const edit: PatientEdit = {
    id,
    updatedAt: row.updated_at,
    values,
    usesSocialName: row.uses_social_name === true,
    guardianConsented: typeof row.guardian_consent_at === 'string',
    responsible: await label(row.responsible_patient_id),
    referredBy: await label(row.referred_by_patient_id),
  }
  return {
    edit,
    channels: (channels.data ?? []) as LeadChannel[],
    insurances: (insurances.data ?? []) as Insurance[],
  }
}
