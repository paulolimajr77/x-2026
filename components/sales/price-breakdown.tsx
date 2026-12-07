'use client'
// Valor cheio, desconto e total explicados (tarefa 1.10c, parte B). O desconto vai na cor de
// destaque; o botão ⓘ abre a explicação ao clicar ou tocar (vale no celular, não só ao passar o
// mouse). Usado na Nova venda e no editor do serviço.
import { Info } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { explainDiscount, formatPercentBp } from '@/lib/services/discount'
import { formatMoney, type Currency, type MoneyLocale } from '@/lib/money'

type Props = {
  /** Valor avulso de uma sessão (centavos). */
  singleCents: number
  qty: number
  totalCents: number
  currency: Currency
  locale: MoneyLocale
  /** Texto do ⓘ: de onde vem o total (pack ou faixa). */
  source?: 'pack' | 'tier' | 'manual'
  className?: string
  testId?: string
}

export function PriceBreakdown({
  singleCents,
  qty,
  totalCents,
  currency,
  locale,
  source = 'tier',
  className,
  testId,
}: Props) {
  const t = useTranslations('priceBreakdown')
  const money = (cents: number) => formatMoney(cents, currency, locale)
  const fullCents = singleCents * qty
  const { discountCents, percentBp, perSessionCents } = explainDiscount(fullCents, totalCents, qty)

  return (
    <div className={className} data-testid={testId ?? 'price-breakdown'}>
      <div className="flex items-start gap-1">
        <dl className="grid flex-1 grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
          <dt className="text-muted-foreground">{t('full')}</dt>
          <dd className="text-right tabular-nums">
            {t('fullValue', { qty, single: money(singleCents), full: money(fullCents) })}
          </dd>
          {discountCents > 0 ? (
            <>
              <dt className="font-medium text-ok">{t('discount')}</dt>
              <dd
                className="text-right font-medium text-ok tabular-nums"
                data-testid="discount-line"
              >
                {t('discountValue', {
                  amount: money(discountCents),
                  percent: formatPercentBp(percentBp),
                })}
              </dd>
            </>
          ) : null}
          <dt className="font-semibold text-ink">{t('total')}</dt>
          <dd className="text-right font-semibold text-ink tabular-nums">
            {t('totalValue', { total: money(totalCents), perSession: money(perSessionCents) })}
          </dd>
        </dl>
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={t('explainLabel')}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-ink desk:size-8"
            >
              <Info aria-hidden="true" className="size-4" />
            </button>
          </PopoverTrigger>
          <PopoverContent className="max-w-xs text-sm" data-testid="price-explain">
            <p>{t('explain')}</p>
            <p className="mt-2 text-muted-foreground">{t(`source.${source}`)}</p>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  )
}
