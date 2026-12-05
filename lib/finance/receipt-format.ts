// Valor, data e forma do recibo no formato da clínica. Módulo puro: o texto da frase é do i18n.
import { formatMoney, type Currency, type MoneyLocale } from '@/lib/money'
import type { Receipt } from './details'

export type ReceiptFormatted = {
  amount: string
  /** Dia do recebimento no fuso da clínica (dd/mm/aaaa). */
  paidOn: string
  /** Nome atual da forma de pagamento; sem ele, a chave gravada; sem nenhuma, vazio. */
  method: string
  /** Cidade da clínica (vazio se não houver). */
  place: string
}

export function formatReceipt(
  receipt: Receipt,
  locale: MoneyLocale,
  currency: Currency,
): ReceiptFormatted {
  return {
    amount: formatMoney(receipt.amount_cents, currency, locale),
    paidOn: new Intl.DateTimeFormat(locale, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: receipt.timezone,
    }).format(new Date(receipt.paid_at)),
    method: receipt.method_name ?? receipt.paid_method ?? '',
    place: receipt.clinic.city ?? '',
  }
}
