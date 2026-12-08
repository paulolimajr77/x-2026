// A venda de pacote ou de plano, do que a tela escolheu até o que o banco recebe
// (public.register_sale). Módulo puro: preço, parcelas, período e atendimentos. Dinheiro em
// centavos inteiros; datas são dias civis. Erros são códigos em Error.message.
import { TZDate } from '@date-fns/tz'
import { addDaysTo, expandInstallments } from '@/lib/finance/recurrence'
import { packQuote, type ServicePack } from '@/lib/services/packs'
import type { Tier } from '@/lib/services/pricing'
import {
  isPricedPerProfessional,
  professionalPrice,
  type ServiceProfessionalRows,
} from '@/lib/services/professional-price'
import { planPeriod, planSessionCount } from './plan'
import { weeklySlots, type WeeklyRule } from './schedule'

export type SaleKind = 'package' | 'plan'
export type PaymentMode = 'upfront' | 'installments' | 'per_session'

export const MAX_SALE_QUANTITY = 999
/** O mesmo teto de lançamentos que public.create_finance_entries grava de uma vez. */
export const MAX_INSTALLMENTS = 60

export type SaleErrorCode =
  | 'discount_exceeds_total'
  | 'installments_mismatch'
  | 'invalid_quantity'
  | 'service_not_sold'
  | 'term_not_offered'
  | 'per_session_only_package'
  | 'appointments_exceed_quantity'
  | 'pack_mismatch'
  | 'pack_required'
  | 'discount_not_allowed'
  | 'sale_professional_required'
  | 'professional_not_in_service'

export class SalePayloadError extends Error {
  constructor(readonly code: SaleErrorCode) {
    super(code)
    this.name = 'SalePayloadError'
  }
}

export type SaleService = {
  id: string
  singlePriceCents: number
  packageDiscountEnabled: boolean
  sellsPackage: boolean
  sellsPlan: boolean
  planSessionsPerWeek: number | null
}
export type PlanTerm = { months: number; monthlyPriceCents: number }

export type InstallmentInput = { amountCents: number; dueDate: string }
export type AppointmentInput = { startsAt: Date; professionalId: string; roomId?: string | null }

export type NewSaleInput = {
  /** Nasce com o painel (crypto.randomUUID): reenviar não grava a venda de novo. */
  clientRequestId: string
  patientId: string
  serviceId: string
  kind: SaleKind
  /** Pacote: quantas sessões. No plano a quantidade vem do período. */
  quantity?: number
  /** Pacote: o pack pronto escolhido (1.10c); a quantidade tem de ser a dele. */
  packId?: string | null
  /** Pacote de serviço com preço por profissional (1.10d): o profissional a que fica preso. */
  professionalId?: string | null
  /** Plano: a vigência, em meses. */
  planMonths?: number
  /** Plano: início do período (padrão: hoje). */
  startDate?: string
  /** Pacote: "usar os atendimentos até"; vazio = não vence. */
  validUntil?: string | null
  /** Padrão: o desconto da faixa (pacote) ou da vigência (plano). */
  discountCents?: number
  paymentMode: PaymentMode
  /** Parcelado: quantas parcelas mensais (padrão 2). */
  installmentCount?: number
  /** Primeiro vencimento (padrão: hoje). */
  firstDue?: string
  /** Lista de parcelas editada na tela: vale no lugar da divisão automática. */
  installments?: InstallmentInput[]
  paymentMethod?: string | null
  /** "Já recebi o primeiro pagamento". */
  firstPaid?: boolean
  salesOwnerUserId?: string | null
  /** "Agendar agora": horários fixos da semana, de onde sai a lista de atendimentos. */
  schedule?: WeeklyRule[]
  /** Lista de atendimentos editada na tela: vale no lugar das regras. */
  appointments?: AppointmentInput[]
}

export type SaleContext = {
  service: SaleService
  tiers: readonly Tier[]
  terms: readonly PlanTerm[]
  /** Packs prontos do serviço (1.10c). */
  packs?: readonly ServicePack[]
  /** Quem faz o serviço e os preços de cada um (1.10d). */
  professionalRows?: ServiceProfessionalRows
  tz: string
  /** Hoje, no fuso da clínica. */
  today: string
}

export type SalePayload = {
  sale: {
    clientRequestId: string
    patientId: string
    serviceId: string
    kind: SaleKind
    quantity: number
    planMonths: number | null
    periodStart: string | null
    periodEnd: string | null
    validUntil: string | null
    fullPriceCents: number
    discountCents: number
    totalCents: number
    unitPriceCents: number
    paymentMode: PaymentMode
    paymentMethod: string | null
    salesOwnerUserId: string | null
    firstPaid: boolean
    servicePackId: string | null
    /** Profissional a que o pacote fica preso (1.10d); nulo = não prende. */
    professionalUserId: string | null
  }
  installments: InstallmentInput[]
  appointments: { startsAt: string; professionalId: string; roomId: string | null }[]
}

const fail = (code: SaleErrorCode): never => {
  throw new SalePayloadError(code)
}

type Priced = {
  quantity: number
  planMonths: number | null
  periodStart: string | null
  periodEnd: string | null
  fullCents: number
  defaultDiscountCents: number
  packId: string | null
  professionalId: string | null
}

function priceSale(input: NewSaleInput, ctx: SaleContext): Priced {
  const { service } = ctx
  if (input.kind === 'package') {
    if (!service.sellsPackage) return fail('service_not_sold')
    const quantity = input.quantity ?? 0
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_SALE_QUANTITY) {
      return fail('invalid_quantity')
    }
    // Preço por profissional (1.10d): o avulso e os packs são os dele, e a venda fica presa a ele.
    const rows = ctx.professionalRows
    let professionalId: string | null = null
    let priced = { ...service }
    let packs = ctx.packs ?? []
    if (rows && isPricedPerProfessional(rows)) {
      if (!input.professionalId) return fail('sale_professional_required')
      if (!rows.professionals.some((p) => p.userId === input.professionalId)) {
        return fail('professional_not_in_service')
      }
      professionalId = input.professionalId
      const own = professionalPrice(service, packs, rows, professionalId)
      priced = { ...service, singlePriceCents: own.singlePriceCents }
      packs = own.packs
    }
    // 1.33: o pacote só se vende por pack cadastrado (valor cheio = total = valor do pack).
    if (!input.packId) return fail('pack_required')
    const pack = packs.find((p) => p.id === input.packId && p.active)
    if (!pack || pack.sessions !== quantity) return fail('pack_mismatch')
    if ((input.discountCents ?? 0) > 0) return fail('discount_not_allowed')
    const quote = packQuote(priced, pack)
    return {
      packId: pack.id,
      professionalId,
      quantity,
      planMonths: null,
      periodStart: null,
      periodEnd: null,
      fullCents: quote.fullCents,
      defaultDiscountCents: quote.discountCents,
    }
  }

  if (!service.sellsPlan || service.planSessionsPerWeek === null) return fail('service_not_sold')
  const months = input.planMonths ?? 0
  const term = ctx.terms.find((t) => t.months === months)
  // Sem o valor de 1 mês não há valor cheio: o serviço sempre tem essa vigência (1.5).
  const monthly = ctx.terms.find((t) => t.months === 1)
  if (!term || !monthly) return fail('term_not_offered')
  const period = planPeriod(input.startDate ?? ctx.today, months)
  const fullCents = monthly.monthlyPriceCents * months
  return {
    quantity: planSessionCount(service.planSessionsPerWeek, period.start, period.end),
    planMonths: months,
    periodStart: period.start,
    periodEnd: period.end,
    fullCents,
    defaultDiscountCents: fullCents - term.monthlyPriceCents * months,
    packId: null,
    professionalId: null,
  }
}

function buildInstallments(
  input: NewSaleInput,
  totalCents: number,
  today: string,
): InstallmentInput[] {
  if (input.paymentMode === 'per_session') return []

  const firstDue = input.firstDue ?? today
  const edited = input.installments
  const count = input.paymentMode === 'upfront' ? 1 : (input.installmentCount ?? 2)
  if (edited) {
    const sum = edited.reduce((acc, i) => acc + i.amountCents, 0)
    const valid =
      edited.length >= 1 &&
      edited.length <= MAX_INSTALLMENTS &&
      (input.paymentMode !== 'upfront' || edited.length === 1) &&
      edited.every((i) => Number.isInteger(i.amountCents) && i.amountCents > 0) &&
      sum === totalCents
    if (!valid) return fail('installments_mismatch')
    return edited.map((i) => ({ amountCents: i.amountCents, dueDate: i.dueDate }))
  }

  if (!Number.isInteger(count) || count < 1 || count > MAX_INSTALLMENTS || totalCents < count) {
    return fail('installments_mismatch')
  }
  if (count === 1) return [{ amountCents: totalCents, dueDate: firstDue }]
  return expandInstallments(totalCents, firstDue, count).map((o) => ({
    amountCents: o.amountCents,
    dueDate: o.dueDate,
  }))
}

function buildAppointments(
  input: NewSaleInput,
  ctx: SaleContext,
  priced: Priced,
): SalePayload['appointments'] {
  let list: AppointmentInput[] = input.appointments ?? []
  if (!input.appointments && input.schedule && input.schedule.length > 0) {
    const start = priced.periodStart ?? ctx.today
    list = weeklySlots(input.schedule, start, priced.quantity, ctx.tz).filter(
      (slot) =>
        !priced.periodEnd || slot.startsAt.getTime() < nextDayStartMs(priced.periodEnd, ctx.tz),
    )
  }
  if (list.length > priced.quantity) return fail('appointments_exceed_quantity')
  return list.map((a) => ({
    startsAt: a.startsAt.toISOString(),
    professionalId: a.professionalId,
    roomId: a.roomId ?? null,
  }))
}

/** O instante em que o dia seguinte ao informado começa no fuso da clínica. */
function nextDayStartMs(dayISO: string, tz: string): number {
  const [y, m, d] = addDaysTo(dayISO, 1).split('-').map(Number)
  return new TZDate(y, m - 1, d, tz).getTime()
}

export function buildSalePayload(input: NewSaleInput, ctx: SaleContext): SalePayload {
  if (input.paymentMode === 'per_session' && input.kind !== 'package') {
    return fail('per_session_only_package')
  }
  const priced = priceSale(input, ctx)

  const discountCents = input.discountCents ?? priced.defaultDiscountCents
  if (!Number.isInteger(discountCents) || discountCents < 0 || discountCents >= priced.fullCents) {
    return fail('discount_exceeds_total')
  }
  const totalCents = priced.fullCents - discountCents
  // Valor de cada sessão (para baixo; a sobra fica no total). No pacote é a faixa quando não há
  // desconto alterado.
  const unitPriceCents = Math.floor(totalCents / priced.quantity)

  return {
    sale: {
      clientRequestId: input.clientRequestId,
      patientId: input.patientId,
      serviceId: input.serviceId,
      kind: input.kind,
      quantity: priced.quantity,
      planMonths: priced.planMonths,
      periodStart: priced.periodStart,
      periodEnd: priced.periodEnd,
      validUntil: input.kind === 'package' ? (input.validUntil ?? null) : null,
      fullPriceCents: priced.fullCents,
      discountCents,
      totalCents,
      unitPriceCents,
      paymentMode: input.paymentMode,
      paymentMethod: input.paymentMethod ?? null,
      salesOwnerUserId: input.salesOwnerUserId ?? null,
      firstPaid: input.firstPaid === true && input.paymentMode !== 'per_session',
      servicePackId: priced.packId,
      professionalUserId: priced.professionalId,
    },
    installments: buildInstallments(input, totalCents, ctx.today),
    appointments: buildAppointments(input, ctx, priced),
  }
}

/** Os nomes de coluna do banco, como public.register_sale espera. */
export function salePayloadToRpc(payload: SalePayload) {
  const { sale } = payload
  return {
    sale: {
      client_request_id: sale.clientRequestId,
      patient_id: sale.patientId,
      service_id: sale.serviceId,
      kind: sale.kind,
      quantity: sale.quantity,
      plan_months: sale.planMonths,
      period_start: sale.periodStart,
      period_end: sale.periodEnd,
      valid_until: sale.validUntil,
      full_price_cents: sale.fullPriceCents,
      discount_cents: sale.discountCents,
      total_cents: sale.totalCents,
      unit_price_cents: sale.unitPriceCents,
      payment_mode: sale.paymentMode,
      payment_method: sale.paymentMethod,
      sales_owner_user_id: sale.salesOwnerUserId,
      first_paid: sale.firstPaid,
      service_pack_id: sale.servicePackId,
      professional_user_id: sale.professionalUserId,
    },
    installments: payload.installments.map((i) => ({
      amount_cents: i.amountCents,
      due_date: i.dueDate,
    })),
    appointments: payload.appointments.map((a) => ({
      starts_at: a.startsAt,
      professional_user_id: a.professionalId,
      room_id: a.roomId,
    })),
  }
}
