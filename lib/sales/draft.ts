// A venda no painel (doc 12 §4c): o que a tela guarda enquanto a pessoa preenche e como isso vira
// a lista de atendimentos e o pedido de prévia. Módulo puro (sem React): serve à tela e aos testes.
import { buildSalePayload, SalePayloadError, type NewSaleInput, type SaleContext } from './payload'
import type { SalePayload, SaleService, PlanTerm } from './payload'
import type { ServicePack } from '@/lib/services/packs'
import type { ServiceProfessionalRows } from '@/lib/services/professional-price'
import type { Tier } from '@/lib/services/pricing'
import { localInstant, weeklySlots, type WeeklyRule } from './schedule'

export const INSTALLMENT_SHORTCUTS = [2, 3, 4, 6, 10] as const
export const MAX_SCHEDULE_RULES = 14

/** Serviço como a tela o recebe: o que é preciso para vender e para marcar. */
export type SaleServiceOption = SaleService & {
  name: string
  durationMin: number
  isGroupClass: boolean
  tiers: Tier[]
  terms: PlanTerm[]
  /** Packs prontos ligados, na ordem da clínica (1.10c). */
  packs: ServicePack[]
  /** Quem faz o serviço e os preços de cada um (1.10d). */
  professionalRows: ServiceProfessionalRows
}

/** Um atendimento da lista gerada (horário do relógio da clínica; cada um é editável). */
export type SlotDraft = { day: string; time: string; professionalId: string; roomId: string }

/** Horário fixo da semana como a tela o edita (campos vazios enquanto a pessoa escolhe). */
export type RuleDraft = { weekday: number; time: string; professionalId: string; roomId: string }

export const clampQuantity = (value: number): number =>
  Number.isFinite(value) ? Math.min(999, Math.max(1, Math.trunc(value))) : 1

/**
 * Os atendimentos que as regras geram a partir do dia de início, no máximo `count` e, no plano,
 * só os que cabem até o fim do período. Regra sem profissional ou com hora inválida não gera.
 */
export function generateSlots(
  rules: readonly RuleDraft[],
  startDay: string,
  count: number,
  tz: string,
  periodEnd: string | null,
): SlotDraft[] {
  const usable: WeeklyRule[] = rules
    .filter((r) => r.professionalId && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time))
    .map((r) => ({
      weekday: r.weekday,
      time: r.time,
      professionalId: r.professionalId,
      ...(r.roomId ? { roomId: r.roomId } : {}),
    }))
  if (usable.length === 0 || count < 1) return []
  return weeklySlots(usable, startDay, count, tz)
    .map((slot) => ({
      day: slot.day,
      time: slot.time,
      professionalId: slot.professionalId,
      roomId: slot.roomId ?? '',
    }))
    .filter((slot) => periodEnd === null || slot.day <= periodEnd)
}

/** Dia e hora completos, mas essa hora não existe nesse dia (mudança de hora): a linha avisa e não grava. */
export function slotHourMissing(slot: SlotDraft, tz: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(slot.day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(slot.time)) {
    return false
  }
  try {
    localInstant(slot.day, slot.time, tz)
    return false
  } catch {
    return true
  }
}

/** O atendimento da lista como o servidor o recebe; nulo se o dia ou a hora estão incompletos. */
export function slotToAppointment(
  slot: SlotDraft,
  tz: string,
): { startsAt: Date; professionalId: string; roomId: string | null } | null {
  if (!slot.professionalId || !/^\d{4}-\d{2}-\d{2}$/.test(slot.day)) return null
  try {
    return {
      startsAt: localInstant(slot.day, slot.time, tz),
      professionalId: slot.professionalId,
      roomId: slot.roomId || null,
    }
  } catch {
    return null
  }
}

export type SalePreview =
  { ok: true; payload: SalePayload } | { ok: false; code: SalePayloadError['code'] | 'invalid' }

/** A mesma conta que o servidor fará, para a tela mostrar valores e conferir antes de enviar. */
export function previewSale(input: NewSaleInput, ctx: SaleContext): SalePreview {
  try {
    return { ok: true, payload: buildSalePayload(input, ctx) }
  } catch (error) {
    if (error instanceof SalePayloadError) return { ok: false, code: error.code }
    if (error instanceof RangeError) return { ok: false, code: 'invalid' }
    throw error
  }
}

export type SubmitBlock = 'invalid_discount' | 'pick_professional' | null

/**
 * O que impede de enviar, antes de falar com o servidor. Desconto digitado que não vale não é
 * ignorado (vender com outro valor); "Agendar agora" sem nenhum atendimento gerado (por exemplo,
 * horário sem profissional) também não vende "sem marcar".
 */
export function submitBlock(state: {
  discountInvalid: boolean
  scheduleNow: boolean
  slots: readonly (unknown | null)[]
}): SubmitBlock {
  if (state.discountInvalid) return 'invalid_discount'
  if (state.scheduleNow && (state.slots.length === 0 || state.slots.some((s) => s === null))) {
    return 'pick_professional'
  }
  return null
}
