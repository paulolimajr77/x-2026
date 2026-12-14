// SÓ SERVIDOR. Leituras da administração da plataforma (funções platform_* do banco).
// Só dado de administração: clínica, módulos e membros (e-mail, perfil, situação).
import 'server-only'
import { requirePlatformAdmin } from '@/lib/admin/guard'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import type { Database } from '@/lib/supabase/types'

export type ClinicStatus = 'trial' | 'active' | 'suspended' | 'closed'
export const CLINIC_STATUSES: ClinicStatus[] = ['trial', 'active', 'suspended', 'closed']

export type ClinicRow = {
  id: string
  name: string
  slug: string
  country: 'BR' | 'PT'
  currency: 'BRL' | 'EUR'
  status: ClinicStatus
  created_at: string
  members: number
}
export type ClinicDetail = ClinicRow & { locale: string; timezone: string }
export type ModuleRow = { module_key: string; enabled: boolean }
export type MemberRow = {
  user_id: string
  email: string
  role_name: string | null
  collaborator_type: string
  status: string
}

type Fn = keyof Database['public']['Functions']

async function rpc<T>(fn: Fn, args?: Database['public']['Functions'][Fn]['Args']): Promise<T> {
  const db = await createSupabaseServerClient()
  const { data, error } = await db.rpc(fn, args)
  if (error) {
    // Página e layout renderizam ao mesmo tempo: se a leitura chegou antes do redirecionamento
    // do layout, o guard decide (404 ou /admin/mfa) em vez de virar erro 500.
    if (error.message === 'platform_admin_required') await requirePlatformAdmin()
    throw new Error(`Admin: falha em ${fn}: ${error.message}`)
  }
  return data as T
}

export const clinicCounts = () =>
  rpc<{ status: ClinicStatus; total: number }[]>('platform_clinic_counts')

export const listClinics = (filters: { search?: string; status?: string; country?: string }) =>
  rpc<ClinicRow[]>('platform_list_clinics', {
    p_search: filters.search || undefined,
    p_status: filters.status || undefined,
    p_country: filters.country || undefined,
  })

export async function getClinic(id: string): Promise<ClinicDetail | null> {
  const rows = await rpc<ClinicDetail[]>('platform_get_clinic', { p_org: id })
  return rows[0] ?? null
}

export const listModules = (id: string) => rpc<ModuleRow[]>('platform_list_modules', { p_org: id })
export const listMembers = (id: string) => rpc<MemberRow[]>('platform_list_members', { p_org: id })

/** Cota mensal de IA da clínica, em centavos de dólar; nulo = sem cota. */
export const getAiAllowance = (id: string) =>
  rpc<number | null>('platform_get_ai_allowance', { p_org: id })

export type ClinicUsage = { used: number; max: number }
export async function getClinicUsage(id: string): Promise<ClinicUsage> {
  const rows = await rpc<ClinicUsage[]>('platform_clinic_usage', { p_org: id })
  return rows[0] ?? { used: 0, max: 0 }
}

/** Números de WhatsApp não desligados e o máximo do plano. */
export async function getChannelUsage(id: string): Promise<ClinicUsage> {
  const rows = await rpc<ClinicUsage[]>('platform_channel_usage', { p_org: id })
  return rows[0] ?? { used: 0, max: 0 }
}

type Rows<F extends Fn> = Database['public']['Functions'][F]['Returns']

/** IA incluída: chaves (só o final, nunca o cifrado) e escolhas de UMA clínica. */
export const listPlatformAiKeys = (id: string) =>
  rpc<Rows<'platform_ai_credentials_of'>>('platform_ai_credentials_of', { p_org: id })
export const listPlatformAiChoices = (id: string) =>
  rpc<Rows<'platform_ai_choices_of'>>('platform_ai_choices_of', { p_org: id })
export const listPlatformAiClinics = () => rpc<Rows<'platform_ai_clinics'>>('platform_ai_clinics')
/** Consumo do mês de UMA clínica (a função devolve sempre uma linha quando a clínica existe). */
export const getPlatformAiUsage = async (id: string) =>
  (await rpc<Rows<'platform_ai_usage'>>('platform_ai_usage', { p_org: id }))[0]
export const listAiCatalog = () => rpc<unknown>('ai_catalog_list')
export const getAiCatalogStatus = () => rpc<Rows<'ai_catalog_status'>>('ai_catalog_status')
export const listPlatformAiPrices = () =>
  rpc<Rows<'platform_list_ai_prices'>>('platform_list_ai_prices')
