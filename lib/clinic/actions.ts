'use server'
// Ações de servidor dos cartões de "Dados da clínica". Cada ação: confere a clínica ativa e a
// permissão clinic_settings.profile_edit, valida com zod (documento pelo país) e grava com o
// contexto de auditoria assinado. A clínica vem de getActiveOrg(), nunca do formulário; o
// banco confere de novo (RLS e gatilhos).
import { revalidatePath } from 'next/cache'
import { checkPermission, getActiveOrg } from '@/lib/auth/guards'
import { createAuditedServerClient } from '@/lib/supabase/server'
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

async function saveCard(card: ClinicProfileCard, form: FormData): Promise<ClinicFormState> {
  const org = await getActiveOrg()
  if (!org) return fail('forbidden')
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

  const values: Record<string, unknown> = { ...parsed.data }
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

export async function saveIdentification(_: ClinicFormState, form: FormData) {
  return saveCard('identification', form)
}
export async function saveLegalRep(_: ClinicFormState, form: FormData) {
  return saveCard('legalRep', form)
}
export async function saveContact(_: ClinicFormState, form: FormData) {
  return saveCard('contact', form)
}
export async function saveSocial(_: ClinicFormState, form: FormData) {
  return saveCard('social', form)
}
export async function saveAddress(_: ClinicFormState, form: FormData) {
  return saveCard('address', form)
}
export async function saveSegments(_: ClinicFormState, form: FormData) {
  return saveCard('segments', form)
}
