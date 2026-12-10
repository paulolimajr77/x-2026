// Marcar só com pagamento confirmado, cheio ou sinal (1.35). Quem decide a situação da marcação é o
// banco; aqui vale a mesma conta, para a tela nunca mostrar um valor diferente do que ele grava.
// Sem texto nem fuso: a tela monta a frase pelo i18n e a hora por lib/dates.ts.
import type { AppSupabaseClient } from '@/lib/supabase/types'

/** Espera pelo pagamento: de 15 minutos a 72 horas (mesmos limites do banco). */
export const HOLD_MIN_MINUTES = 15
export const HOLD_MAX_MINUTES = 4320
export const HOLD_DEFAULT_MINUTES = 120

export type BookingMode = 'off' | 'deposit' | 'full'
export type Forfeit = 'deposit' | 'full'

/** A regra da clínica (Configurações › Horários). De fábrica: desligada, espera de 2 h, perde tudo. */
export type BookingPaymentRule = {
  mode: BookingMode
  /** Só no modo Sinal (1 a 100). */
  depositPercent: number | null
  holdMinutes: number
  /** O que o paciente perde ao desmarcar fora do prazo (1.34), com Sinal. */
  forfeit: Forfeit
}

export const DEFAULT_BOOKING_RULE: BookingPaymentRule = {
  mode: 'off',
  depositPercent: null,
  holdMinutes: HOLD_DEFAULT_MINUTES,
  forfeit: 'full',
}

/**
 * Sinal = porcentagem do valor, arredondada para baixo ao centavo, no mínimo 1 centavo e nunca mais
 * que o valor (mesma conta de app.appointment_create_charge). O restante é o que sobra.
 */
export function depositFor(
  priceCents: number,
  percent: number,
): { depositCents: number; balanceCents: number } {
  if (!Number.isInteger(percent) || percent < 1 || percent > 100) {
    throw new RangeError('invalid_percent')
  }
  if (!Number.isInteger(priceCents) || priceCents < 0) throw new RangeError('invalid_price')
  const depositCents = Math.min(Math.max(Math.floor((priceCents * percent) / 100), 1), priceCents)
  return { depositCents, balanceCents: priceCents - depositCents }
}

/**
 * Quanto falta da espera. Vence no instante do prazo (o banco expira quando o prazo é menor ou igual
 * a agora). Não lê o relógio: só o `now` recebido decide.
 */
export function holdLabel(
  holdUntil: string,
  now: string,
): { expired: boolean; hours: number; minutes: number } {
  const left = Date.parse(holdUntil) - Date.parse(now)
  if (!(left > 0)) return { expired: true, hours: 0, minutes: 0 }
  // Arredonda para cima: com segundos de sobra ainda aparece "faltam 1 min", nunca "0 h 0 min".
  const total = Math.ceil(left / 60_000)
  return { expired: false, hours: Math.floor(total / 60), minutes: total % 60 }
}

/** A regra da clínica; sem linha em org_settings valem os padrões de fábrica, como no banco. */
export async function loadBookingPayment(
  db: AppSupabaseClient,
  orgId: string,
): Promise<BookingPaymentRule> {
  const { data, error } = await db
    .from('org_settings')
    .select(
      'booking_payment_mode, booking_deposit_percent, booking_hold_minutes, late_cancel_forfeit',
    )
    .eq('organization_id', orgId)
    .maybeSingle()
  if (error) throw new Error(`Pagamento para marcar: falha ao ler: ${error.message}`)
  if (!data) return DEFAULT_BOOKING_RULE
  return {
    mode: data.booking_payment_mode as BookingMode,
    depositPercent: data.booking_deposit_percent,
    holdMinutes: data.booking_hold_minutes,
    forfeit: data.late_cancel_forfeit as Forfeit,
  }
}
