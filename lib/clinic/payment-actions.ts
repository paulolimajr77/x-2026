'use server'
// Liga/desliga uma forma de pagamento da clínica. A clínica vem de getOrgForWrite() (a ativa; o
// id da tela só é comparado); a permissão é conferida aqui e de novo pelo banco (RLS e gatilho).
// O erro do banco vira chave de messages/*.json › paymentSettings.errors.*.
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { checkPermission } from '@/lib/auth/guards'
import { isPaymentMethodOf } from '@/lib/payment-methods'
import { createAuditedServerClient } from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'

export type PaymentMethodResult = { ok: true } | { ok: false; error: string }

const input = z.object({ method_key: z.string().min(1).max(40), accepted: z.boolean() })

export async function setPaymentMethodAccepted(
  renderedOrgId: string,
  method_key: string,
  accepted: boolean,
): Promise<PaymentMethodResult> {
  const parsed = input.safeParse({ method_key, accepted })
  if (!parsed.success) return { ok: false, error: 'invalid_payment_method' }

  const { org, refusal } = await getOrgForWrite(renderedOrgId)
  if (!org) return { ok: false, error: refusal }
  const permission = await checkPermission('clinic_settings.payment_methods_edit')
  if (!permission.allowed) return { ok: false, error: 'forbidden' }
  if (!isPaymentMethodOf(org.country, parsed.data.method_key)) {
    return { ok: false, error: 'invalid_payment_method' }
  }

  const client = await createAuditedServerClient()
  if (!client) return { ok: false, error: 'forbidden' }
  const { error } = await client.from('org_payment_methods').upsert(
    {
      organization_id: org.id,
      method_key: parsed.data.method_key,
      accepted: parsed.data.accepted,
    },
    { onConflict: 'organization_id,method_key' },
  )
  if (error) {
    if (error.message.includes('invalid_payment_method')) {
      return { ok: false, error: 'invalid_payment_method' }
    }
    if (error.code === '42501') return { ok: false, error: 'forbidden' }
    return { ok: false, error: 'generic' }
  }

  revalidatePath('/configuracoes/pagamentos')
  return { ok: true }
}
