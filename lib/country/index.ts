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
  currency: Currency
  defaultLocale: MoneyLocale
  defaultTimezone: string
  taxIdKinds: TaxIdKind[]
  phonePrefix: '+55' | '+351'
  postalCodePattern: RegExp
  paymentMethods: PaymentMethodKey[]
  insuranceStarterList: string[]
  nationalHolidays: (year: number) => Holiday[]
  suggestedHolidays: (year: number) => Holiday[]
}

export function getCountryConfig(country: CountryCode): CountryConfig {
  return country === 'BR' ? BR : PT
}
