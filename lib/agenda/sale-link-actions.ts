'use server'
// O atendimento numa venda de pacote: as vendas que podem recebê-lo e "Usar neste pacote".
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'
import {
  allowed,
  dbKey,
  done,
  INSTANT,
  no,
  writing,
  type ChargeRow,
  type PanelResult,
} from './action-helpers'
import type { ChargeOption } from './charge'

export type PackageOption = ChargeOption & {
  paymentMode: 'upfront' | 'installments' | 'per_session'
  /** Valor da sessão; nulo para quem não vê o financeiro. */
  unitPriceCents: number | null
}

/** As vendas do paciente que podem receber este atendimento. Só lê. */
export async function getAppointmentSaleOptions(
  renderedOrgId: string,
  appointmentId: string,
): Promise<{ ok: boolean; error: string | null; options: PackageOption[] }> {
  const none = (error: string) => ({ ok: false, error, options: [] })
  const ctx = await allowed(await getOrgForWrite(renderedOrgId), 'agenda.edit')
  if (ctx.refusal !== null) return none(ctx.refusal)
  if (!z.uuid().safeParse(appointmentId).success) return none('appointmentNotFound')
  const client = await createSupabaseServerClient()
  if (!client) return none('forbidden')
  const { data, error } = await client.rpc('appointment_sale_options', {
    p_org: ctx.org.id,
    p_appointment_id: appointmentId,
  })
  if (error) return none(dbKey(error, ctx.org.id))
  return {
    ok: true,
    error: null,
    options: (
      data as (Omit<ChargeRow, 'sales_owner_user_id'> & {
        payment_mode: PackageOption['paymentMode']
        unit_price_cents: number | null
      })[]
    ).map((row) => ({
      saleId: row.sale_id,
      kind: row.kind,
      quantity: row.quantity,
      remaining: row.remaining,
      unscheduled: row.unscheduled,
      validUntil: row.valid_until,
      periodEnd: row.period_end,
      soldOn: row.sold_on,
      paymentMode: row.payment_mode,
      unitPriceCents: row.unit_price_cents,
    })),
  }
}

/** "Usar neste pacote": o atendimento passa a contar na venda escolhida. */
export async function moveAppointmentToSale(
  renderedOrgId: string,
  appointmentId: string,
  saleId: string,
  seenUpdatedAt: string,
): Promise<PanelResult> {
  const ctx = await writing(
    await getOrgForWrite(renderedOrgId),
    'agenda.edit',
    z.uuid().safeParse(appointmentId).success,
  )
  if (ctx.refusal !== null) return no(ctx.refusal)
  if (!z.uuid().safeParse(saleId).success) return no('saleUnavailable')
  if (!INSTANT.test(seenUpdatedAt)) return no('appointmentChanged')
  const { error } = await ctx.client.rpc('move_appointment_to_sale', {
    p_org: ctx.org.id,
    p_appointment_id: appointmentId,
    p_sale_id: saleId,
    p_seen_updated_at: seenUpdatedAt,
  })
  return error ? no(dbKey(error, ctx.org.id)) : done()
}
