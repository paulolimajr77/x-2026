import type { Currency, MoneyLocale } from '@/lib/money'
import { BR } from './br'
import type { Holiday } from './holidays'
import { PT } from './pt'
import type { TaxIdKind } from './tax-id'

export type { Holiday } from './holidays'
export type { TaxIdKind } from './tax-id'
export { validateTaxId } from './tax-id'

export type CountryCode = 'BR' | 'PT'

export type PaymentMethodKey =
  | 'pix'
  | 'cash'
  | 'debit_card'
  | 'credit_card'
  | 'boleto'
  | 'bank_transfer'
  | 'wallet_link'
  | 'wellhub'
  | 'totalpass'
  | 'other'
  | 'mbway'
  | 'multibanco'
  | 'sepa_transfer'

export type CountryConfig = {
  readonly currency: Currency
  readonly defaultLocale: MoneyLocale
  readonly defaultTimezone: string
  readonly taxIdKinds: readonly TaxIdKind[]
  readonly phonePrefix: '+55' | '+351'
  readonly postalCodePattern: RegExp
  readonly paymentMethods: readonly PaymentMethodKey[]
  readonly insuranceStarterList: readonly string[]
  nationalHolidays: (year: number) => Holiday[]
  suggestedHolidays: (year: number) => Holiday[]
}

export function getCountryConfig(country: CountryCode): CountryConfig {
  if (country === 'BR') return BR
  if (country === 'PT') return PT
  throw new Error(`País sem configuração: ${String(country)}`)
}
