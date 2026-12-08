// Preço do atendimento avulso (1.32-I, decisão do dono de 07/12): vem da tabela (o do
// profissional no serviço, 1.10d, ou o do serviço). Diferente disso só com a permissão
// agenda.price_override e uma justificativa. O banco confere de novo (app.appointments_price_guard).

export const PRICE_NOTE_MAX = 200

export function tablePrice(input: {
  servicePriceCents: number | null
  professionalPriceCents: number | null
}): number | null {
  return input.professionalPriceCents ?? input.servicePriceCents
}

export type PriceDecision =
  | { ok: true; priceCents: number; note: string | null }
  | { ok: false; error: 'priceNotAllowed' | 'priceNoteRequired' | 'invalidPrice' }

export function priceDecision(input: {
  /** Preço de tabela (nulo = serviço sem preço avulso). */
  table: number | null
  /** Preço enviado pela tela (nulo = não mandou: vale o de tabela). */
  sent: number | null
  canOverride: boolean
  note: string | null
}): PriceDecision {
  const price = input.sent ?? input.table
  if (price === null || price <= 0) return { ok: false, error: 'invalidPrice' }
  if (price === input.table) return { ok: true, priceCents: price, note: null }
  if (!input.canOverride) return { ok: false, error: 'priceNotAllowed' }
  const note = (input.note ?? '').trim()
  if (note === '' || note.length > PRICE_NOTE_MAX) return { ok: false, error: 'priceNoteRequired' }
  return { ok: true, priceCents: price, note }
}
