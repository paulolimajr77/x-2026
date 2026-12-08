'use client'
// O recibo (pt-BR) ou comprovativo de pagamento não fiscal (pt-PT), para imprimir ou salvar em
// PDF. Sem valor por extenso e sem numeração (decisão desta tarefa). Na impressão, só a folha:
// a casca do app e o botão somem (print:hidden).
import { PrinterIcon } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import type { Receipt as ReceiptData } from '@/lib/finance/details'
import { formatReceipt } from '@/lib/finance/receipt-format'
import type { Money } from './shared'

export function Receipt({ receipt, money: format }: { receipt: ReceiptData; money: Money }) {
  const t = useTranslations('finance')
  const out = formatReceipt(receipt, format.locale, format.currency)
  const { clinic, payer } = receipt
  const contact = [clinic.tax_id ? t('receipt.clinicTaxId', { taxId: clinic.tax_id }) : null]
    .concat([clinic.address, clinic.email])
    .filter(Boolean)

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 print:max-w-none">
      <div className="flex justify-end print:hidden">
        <Button type="button" className="max-desk:min-h-11" onClick={() => window.print()}>
          <PrinterIcon aria-hidden="true" />
          {t('receipt.print')}
        </Button>
      </div>
      <article
        data-testid="receipt"
        className="flex flex-col gap-8 rounded-xl border bg-card p-8 break-words text-ink max-tab:p-5 print:border-0 print:p-0 print:shadow-none"
      >
        <header className="flex flex-col gap-1">
          <p className="text-lg font-bold">{clinic.name}</p>
          {contact.length > 0 ? (
            <p className="text-xs text-muted-foreground">{contact.join(' · ')}</p>
          ) : null}
        </header>
        <h1 className="text-2xl font-bold">{t('receipt.title')}</h1>
        <p className="text-base leading-relaxed">
          {t('receipt.body', {
            payer: payer.name ?? '—',
            hasTaxId: payer.tax_id ? 'yes' : 'no',
            taxId: payer.tax_id ?? '',
            amount: out.amount,
            description: receipt.description,
            date: out.paidOn,
            hasMethod: out.method ? 'yes' : 'no',
            method: out.method,
          })}
        </p>
        {payer.insurance ? (
          <p className="text-sm" data-testid="receipt-insurance">
            {payer.insurance.number
              ? t('receipt.insuranceNumber', {
                  insurance: payer.insurance.name,
                  number: payer.insurance.number,
                })
              : t('receipt.insurance', { insurance: payer.insurance.name })}
          </p>
        ) : null}
        <p>
          {out.place
            ? t('receipt.placeDate', { place: out.place, date: out.paidOn })
            : t('receipt.dateOnly', { date: out.paidOn })}
        </p>
        <div className="mt-6 flex flex-col gap-1">
          <div className="h-px w-72 max-w-full bg-ink" aria-hidden="true" />
          <p className="text-sm">{t('receipt.signature', { clinic: clinic.name })}</p>
        </div>
        <footer className="text-xs text-muted-foreground">{t('receipt.footer')}</footer>
      </article>
    </div>
  )
}
