// Formas de pagamento aceitas pela clínica (doc 12 §32). Módulo puro: serve ao servidor, à
// tela e aos testes. A lista de cada país vem de getCountryConfig (e é a mesma que o banco
// usa em app.country_payment_methods; o teste payment-methods.test.ts garante a igualdade).
// Sem linha em org_payment_methods = aceita.
import { getCountryConfig, type CountryCode, type PaymentMethodKey } from '@/lib/country'

export type PaymentMethodGroup = 'means' | 'platforms'

export const PAYMENT_METHOD_GROUP: Record<PaymentMethodKey, PaymentMethodGroup> = {
  pix: 'means',
  cash: 'means',
  debit_card: 'means',
  credit_card: 'means',
  boleto: 'means',
  bank_transfer: 'means',
  wallet_link: 'means',
  wellhub: 'platforms',
  totalpass: 'platforms',
  other: 'means',
  mbway: 'means',
  multibanco: 'means',
  sepa_transfer: 'means',
}

export const PAYMENT_METHOD_GROUPS: readonly PaymentMethodGroup[] = ['means', 'platforms']

export type PaymentMethodRow = { method_key: string; accepted: boolean }

/** Formas aceitas hoje, na ordem do país. Linha de forma que não é do país é ignorada. */
export function acceptedPaymentMethods(
  country: CountryCode,
  rows: readonly PaymentMethodRow[],
): PaymentMethodKey[] {
  const refused = new Set(rows.filter((r) => !r.accepted).map((r) => r.method_key))
  return getCountryConfig(country).paymentMethods.filter((m) => !refused.has(m))
}

/** Separa uma lista nos dois grupos da tela, mantendo a ordem. */
export function groupedPaymentMethods(
  methods: readonly PaymentMethodKey[],
): Record<PaymentMethodGroup, PaymentMethodKey[]> {
  return {
    means: methods.filter((m) => PAYMENT_METHOD_GROUP[m] === 'means'),
    platforms: methods.filter((m) => PAYMENT_METHOD_GROUP[m] === 'platforms'),
  }
}

export function isPaymentMethodOf(country: CountryCode, key: string): key is PaymentMethodKey {
  return (getCountryConfig(country).paymentMethods as readonly string[]).includes(key)
}
