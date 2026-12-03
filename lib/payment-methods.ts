// Formas de pagamento aceitas pela clínica (doc 12 §32). Módulo puro: serve ao servidor, à
// tela e aos testes. A lista de cada país vem de getCountryConfig (e é a mesma que o banco
// usa em app.country_payment_methods; o teste payment-methods.test.ts garante a igualdade).
// Sem linha em org_payment_methods = aceita. A clínica pode trocar o nome de uma forma do país
// (name) e criar formas próprias (chave custom_…, sempre com nome).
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

export type PaymentMethodRow = { method_key: string; accepted: boolean; name?: string | null }

export type ClinicPaymentMethod = {
  key: string
  /** Nome escolhido pela clínica; null = nome padrão do país. */
  name: string | null
  accepted: boolean
  custom: boolean
  group: PaymentMethodGroup
}

/** Formato da chave de forma própria (o mesmo do banco, app.guard_payment_method). */
export const CUSTOM_METHOD_KEY = /^custom_[0-9a-f]{16}$/
export const PAYMENT_METHOD_NAME_MAX = 40

/**
 * Todas as formas da clínica: as do país, na ordem do país, e depois as próprias, por nome.
 * Linha de chave que não é do país nem própria é ignorada.
 */
export function clinicPaymentMethods(
  country: CountryCode,
  rows: readonly PaymentMethodRow[],
): ClinicPaymentMethod[] {
  const byKey = new Map(rows.map((r) => [r.method_key, r]))
  const fixed = getCountryConfig(country).paymentMethods.map((key) => {
    const row = byKey.get(key)
    return {
      key,
      name: row?.name ?? null,
      accepted: row?.accepted ?? true,
      custom: false,
      group: PAYMENT_METHOD_GROUP[key],
    }
  })
  const own = rows
    .flatMap((r) =>
      CUSTOM_METHOD_KEY.test(r.method_key) && r.name
        ? [
            {
              key: r.method_key,
              name: r.name,
              accepted: r.accepted,
              custom: true,
              group: 'means' as const,
            },
          ]
        : [],
    )
    .sort((a, b) => a.name.localeCompare(b.name, 'pt'))
  return [...fixed, ...own]
}

/** Chaves aceitas hoje (do país e próprias), na ordem da lista. */
export function acceptedPaymentMethods(
  country: CountryCode,
  rows: readonly PaymentMethodRow[],
): string[] {
  return clinicPaymentMethods(country, rows)
    .filter((m) => m.accepted)
    .map((m) => m.key)
}

/** Separa a lista nos dois grupos da tela, mantendo a ordem. */
export function groupedPaymentMethods(
  methods: readonly ClinicPaymentMethod[],
): Record<PaymentMethodGroup, ClinicPaymentMethod[]> {
  return {
    means: methods.filter((m) => m.group === 'means'),
    platforms: methods.filter((m) => m.group === 'platforms'),
  }
}

/** Nome digitado, sem sobras nas pontas; null se vazio, longo demais ou com caractere de controle. */
export function parsePaymentMethodName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const name = raw.normalize('NFC').trim()
  const length = [...name].length // caracteres, como o char_length do banco
  if (length === 0 || length > PAYMENT_METHOD_NAME_MAX || /\p{Cc}/u.test(name)) return null
  return name
}

/**
 * O nome repete o nome padrão (traduzido) de outra forma do país? O padrão da própria forma
 * (ownKey) não conta. Sem diferença entre maiúsculas e minúsculas, como no banco.
 */
export function isDefaultNameOfAnother(
  name: string,
  ownKey: string | null,
  defaults: Readonly<Record<string, string>>,
): boolean {
  const wanted = name.toLowerCase()
  return Object.entries(defaults).some(
    ([key, label]) => key !== ownKey && label.toLowerCase() === wanted,
  )
}

export function isPaymentMethodOf(country: CountryCode, key: string): key is PaymentMethodKey {
  return (getCountryConfig(country).paymentMethods as readonly string[]).includes(key)
}
