'use server'
// Ações de servidor dos cartões de "Dados da clínica". Cada ação: confere a clínica ativa e a
// permissão clinic_settings.profile_edit, valida com zod (documento pelo país) e grava com o
// contexto de auditoria assinado. A clínica vem de getOrgForWrite() (a ativa; o id da tela só é
// comparado), nunca do formulário; o banco confere de novo (RLS e gatilhos).
import { revalidatePath } from 'next/cache'
import { checkPermission } from '@/lib/auth/guards'
import { createAuditedServerClient } from '@/lib/supabase/server'
import type { Database } from '@/lib/supabase/types'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import {
  INITIAL_FORM_STATE,
  clinicProfileSchema,
  rawCardValues,
  type ClinicFormState,
  type ClinicProfileCard,
} from './profile'

const fail = (error: string, fieldErrors: Record<string, string> = {}): ClinicFormState => ({
  ok: false,
  error,
  fieldErrors,
})

async function saveCard(
  card: ClinicProfileCard,
  renderedOrgId: string,
  form: FormData,
): Promise<ClinicFormState> {
  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return fail(refusal)
  const permission = await checkPermission('clinic_settings.profile_edit')
  if (!permission.allowed) return fail('forbidden')

  const parsed = clinicProfileSchema(org.country)[card].safeParse(rawCardValues(card, form))
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const name = String(issue.path[0] ?? '')
      if (name && !(name in fieldErrors)) fieldErrors[name] = issue.message
    }
    return fail('invalidValue', fieldErrors)
  }

  const values: Database['public']['Tables']['clinic_profiles']['Update'] = { ...parsed.data }
  if (card === 'identification' && values.account_type === 'individual') {
    // Pessoa física: não há nome fantasia nem responsável legal (doc 12 §34).
    Object.assign(values, {
      trade_name: null,
      legal_rep_name: null,
      legal_rep_role: null,
      legal_rep_tax_id: null,
      legal_rep_email: null,
      legal_rep_phone_e164: null,
    })
  }

  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')
  const { data, error } = await client
    .from('clinic_profiles')
    .update(values)
    .eq('organization_id', org.id)
    .select('organization_id')
  if (error) return fail('generic')
  // RLS que não encontra a linha devolve 0 linhas, sem erro: é recusa.
  if (!data || data.length !== 1) return fail('forbidden')

  revalidatePath('/configuracoes')
  return { ...INITIAL_FORM_STATE, ok: true }
}

export async function saveIdentification(
  renderedOrgId: string,
  _: ClinicFormState,
  form: FormData,
) {
  return saveCard('identification', renderedOrgId, form)
}
export async function saveLegalRep(renderedOrgId: string, _: ClinicFormState, form: FormData) {
  return saveCard('legalRep', renderedOrgId, form)
}
export async function saveContact(renderedOrgId: string, _: ClinicFormState, form: FormData) {
  return saveCard('contact', renderedOrgId, form)
}
export async function saveSocial(renderedOrgId: string, _: ClinicFormState, form: FormData) {
  return saveCard('social', renderedOrgId, form)
}
export async function saveAddress(renderedOrgId: string, _: ClinicFormState, form: FormData) {
  return saveCard('address', renderedOrgId, form)
}
export async function saveSegments(renderedOrgId: string, _: ClinicFormState, form: FormData) {
  return saveCard('segments', renderedOrgId, form)
}
