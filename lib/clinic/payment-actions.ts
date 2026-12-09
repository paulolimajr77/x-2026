'use server'
// Formas de pagamento da clínica: liga/desliga, cria forma própria e troca o nome. A clínica vem
// de getOrgForWrite() (a ativa; o id da tela só é comparado); a permissão é conferida aqui e de
// novo pelo banco (RLS e gatilho). O erro do banco vira chave de
// messages/*.json › paymentSettings.errors.*.
import { randomBytes } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { isClinicAdmin } from '@/lib/roles/admin'
import { getCountryConfig, type CountryCode } from '@/lib/country'
import { logError } from '@/lib/observability/log-error'
import {
  CUSTOM_METHOD_KEY,
  isDefaultNameOfAnother,
  isPaymentMethodOf,
  parsePaymentMethodName,
} from '@/lib/payment-methods'
import { createAuditedServerClient } from '@/lib/supabase/server'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { getOrgForWrite, type OrgForWrite } from '@/lib/tenancy/write-org'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

export type PaymentMethodResult = { ok: true } | { ok: false; error: string }

const methodKey = z.string().min(1).max(40)
const toggle = z.object({ method_key: methodKey, accepted: z.boolean() })

const fail = (error: string): PaymentMethodResult => ({ ok: false, error })

async function context(result: OrgForWrite) {
  if (!result.org) return result
  const permission = await checkPermission('clinic_settings.payment_methods_edit')
  return permission.allowed ? result : { org: null, refusal: 'forbidden' as const }
}

/** Nomes padrão das formas do país, no idioma da clínica. */
function defaultNames(country: CountryCode, locale: string): Record<string, string> {
  const labels = (locale === 'pt-PT' ? ptPT : ptBR).paymentMethods
  return Object.fromEntries(getCountryConfig(country).paymentMethods.map((k) => [k, labels[k]]))
}

function dbFailure(
  error: { code?: string | null; message: string },
  orgId: string,
): PaymentMethodResult {
  if (error.message.includes('invalid_payment_method')) return fail('invalid_payment_method')
  if (error.code === '23505' && error.message.includes('org_payment_methods_name_unique')) {
    return fail('duplicate_name')
  }
  if (error.message.includes('invalid_days')) return fail('invalid_days')
  if (error.code === '23514') return fail('invalid_name')
  if (error.code === '42501') return fail('forbidden')
  logError(error, { route: 'payment-methods', orgId })
  return fail('generic')
}

function done(): PaymentMethodResult {
  revalidatePath('/configuracoes/pagamentos')
  return { ok: true }
}

/** Altera uma forma própria que já existe nesta clínica; nunca cria. */
async function updateOwn(
  client: AppSupabaseClient,
  orgId: string,
  key: string,
  values: { accepted: boolean } | { name: string },
): Promise<PaymentMethodResult> {
  const { data, error } = await client
    .from('org_payment_methods')
    .update(values)
    .eq('organization_id', orgId)
    .eq('method_key', key)
    .select('method_key')
  if (error) return dbFailure(error, orgId)
  // RLS ou filtro que não encontra a linha devolve 0 linhas, sem erro: é recusa.
  if (!data || data.length !== 1) return fail('invalid_payment_method')
  return done()
}

/**
 * Grava só as colunas informadas na linha de uma forma do país, criando a linha se faltar (a
 * coluna accepted tem padrão true no banco: renomear não mexe na chave liga/desliga).
 */
async function saveCountry(
  client: AppSupabaseClient,
  orgId: string,
  key: string,
  values: { accepted: boolean } | { name: string | null },
): Promise<PaymentMethodResult> {
  const { error } = await client
    .from('org_payment_methods')
    .upsert(
      { organization_id: orgId, method_key: key, ...values },
      { onConflict: 'organization_id,method_key' },
    )
  return error ? dbFailure(error, orgId) : done()
}

export async function setPaymentMethodAccepted(
  renderedOrgId: string,
  method_key: string,
  accepted: boolean,
): Promise<PaymentMethodResult> {
  const { org, refusal } = await context(await getOrgForWrite(renderedOrgId))
  if (!org) return fail(refusal)
  const parsed = toggle.safeParse({ method_key, accepted })
  if (!parsed.success) return fail('invalid_payment_method')
  const key = parsed.data.method_key
  const custom = CUSTOM_METHOD_KEY.test(key)
  if (!custom && !isPaymentMethodOf(org.country, key)) return fail('invalid_payment_method')

  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')
  const values = { accepted: parsed.data.accepted }
  return custom ? updateOwn(client, org.id, key, values) : saveCountry(client, org.id, key, values)
}

export async function createPaymentMethod(
  renderedOrgId: string,
  rawName: string,
): Promise<PaymentMethodResult> {
  const { org, refusal } = await context(await getOrgForWrite(renderedOrgId))
  if (!org) return fail(refusal)
  const name = parsePaymentMethodName(z.string().catch('').parse(rawName))
  if (!name) return fail('invalid_name')
  if (isDefaultNameOfAnother(name, null, defaultNames(org.country, org.locale))) {
    return fail('duplicate_name')
  }

  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')
  const { error } = await client.from('org_payment_methods').insert({
    organization_id: org.id,
    method_key: `custom_${randomBytes(8).toString('hex')}`,
    name,
    accepted: true,
  })
  return error ? dbFailure(error, org.id) : done()
}

/** Prazo (em dias) para reabrir um recebimento; só o Administrador muda, fora de 0 a 90 nem chega ao banco. */
export async function setEntryReopenDays(
  renderedOrgId: string,
  days: number,
): Promise<PaymentMethodResult> {
  const { org, refusal } = await context(await getOrgForWrite(renderedOrgId))
  if (!org) return fail(refusal)
  const parsed = z.number().int().min(0).max(90).safeParse(days)
  if (!parsed.success) return fail('invalid_days')
  const client = await createAuditedServerClient()
  if (!client || !(await isClinicAdmin(client, org.id))) return fail('forbidden')
  const { error } = await client.rpc('set_entry_reopen_days', {
    p_org: org.id,
    p_days: parsed.data,
  })
  return error ? dbFailure(error, org.id) : done()
}

/** name = null repõe o nome padrão do país; forma própria não tem padrão para repor. */
export async function renamePaymentMethod(
  renderedOrgId: string,
  method_key: string,
  rawName: string | null,
): Promise<PaymentMethodResult> {
  const { org, refusal } = await context(await getOrgForWrite(renderedOrgId))
  if (!org) return fail(refusal)
  const parsedKey = methodKey.safeParse(method_key)
  if (!parsedKey.success) return fail('invalid_payment_method')
  const key = parsedKey.data
  const custom = CUSTOM_METHOD_KEY.test(key)
  if (!custom && !isPaymentMethodOf(org.country, key)) return fail('invalid_payment_method')

  const defaults = defaultNames(org.country, org.locale)
  let name: string | null = null
  if (rawName !== null) {
    name = parsePaymentMethodName(rawName)
    if (!name) return fail('invalid_name')
    if (isDefaultNameOfAnother(name, key, defaults)) return fail('duplicate_name')
  }

  const client = await createAuditedServerClient()
  if (!client) return fail('forbidden')
  if (custom) {
    return name ? updateOwn(client, org.id, key, { name }) : fail('invalid_name')
  }
  // Salvar o próprio nome padrão é o mesmo que repor.
  return saveCountry(client, org.id, key, { name: name === defaults[key] ? null : name })
}
