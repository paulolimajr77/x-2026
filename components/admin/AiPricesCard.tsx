'use client'
// /admin › IA das clínicas: o preço manual, que substitui o do catálogo ou cobre modelo que ele não
// tem (2.7p). Salvar de novo o mesmo provedor e modelo troca o preço.
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { deletePlatformAiPrice, savePlatformAiPrice } from '@/lib/admin/ai-actions'
import { ADMIN_LOCALE } from '@/lib/admin/locale'
import { AI_PROVIDERS, type AiProvider } from '@/lib/ai/catalog'
import { AI_CURRENCY_SYMBOL } from '@/lib/ai/currency'
import { formatInstant } from '@/lib/dates'
import { usdMicrosToInput } from '@/lib/money'
import type { Database } from '@/lib/supabase/database.types'

export type AiPriceRow =
  Database['public']['Functions']['platform_list_ai_prices']['Returns'][number]

function Field({
  label,
  name,
  required,
  mode = 'decimal',
}: {
  label: string
  name: string
  required?: boolean
  mode?: 'decimal' | 'numeric' | 'text'
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 font-semibold">
      {label}
      <Input name={name} inputMode={mode} required={required} autoComplete="off" />
    </label>
  )
}

export function AiPricesCard({
  prices,
  catalogSyncedAt,
}: {
  prices: AiPriceRow[]
  /** Última atualização do catálogo; null = nunca. */
  catalogSyncedAt: string | null
}) {
  const t = useTranslations('adminAi.prices')
  const tAi = useTranslations('aiSettings')
  const tConfirm = useTranslations('confirmations.aiPriceDelete')
  const [error, setError] = useState<string | null>(null)
  const [removing, setRemoving] = useState<AiPriceRow | null>(null)
  const [pending, startTransition] = useTransition()

  const save = (event: React.FormEvent<HTMLFormElement>) => {
    // Sem `action`: o React 19 limparia os campos mesmo quando o preço é recusado.
    event.preventDefault()
    const form = event.currentTarget
    const fd = new FormData(form)
    setError(null)
    startTransition(async () => {
      const result = await savePlatformAiPrice(null, fd)
      if (result.ok) form.reset()
      else setError(result.error ?? 'generic')
    })
  }

  const remove = (price: AiPriceRow) => {
    setError(null)
    startTransition(async () => {
      const result = await deletePlatformAiPrice(price.provider, price.model)
      if (!result.ok) setError(result.error ?? 'generic')
      setRemoving(null)
    })
  }

  const value = (micros: number | null) =>
    micros === null ? '—' : `${AI_CURRENCY_SYMBOL} ${usdMicrosToInput(micros)}`

  return (
    <Card className="mt-4 min-w-0" data-testid="ai-prices">
      <CardContent>
        <details>
          <summary className="min-h-11 cursor-pointer py-2.5">
            <h2 className="inline text-[1.1em] font-semibold">{t('title')}</h2>
          </summary>
          <div className="flex flex-col gap-4 pt-2">
            <div>
              <p className="text-muted-foreground">{t('hint')}</p>
              <p className="text-xs text-muted-foreground">
                {catalogSyncedAt
                  ? t('catalogUpdated', {
                      date: formatInstant(catalogSyncedAt, ADMIN_LOCALE, 'UTC', 'dayMonthYear'),
                    })
                  : t('catalogNever')}
              </p>
            </div>

            {prices.length === 0 ? (
              <p className="text-muted-foreground">{t('empty')}</p>
            ) : (
              <Table className="table-cards">
                <TableHeader>
                  <TableRow>
                    <TableHead>{tAi('pointProvider')}</TableHead>
                    <TableHead>{tAi('pointModel')}</TableHead>
                    <TableHead>{t('input')}</TableHead>
                    <TableHead>{t('output')}</TableHead>
                    <TableHead>{t('cached')}</TableHead>
                    <TableHead>{t('longTier')}</TableHead>
                    <TableHead>{t('catalog')}</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {prices.map((p) => (
                    <TableRow key={`${p.provider}:${p.model}`} data-testid="ai-price-row">
                      <TableCell data-label={tAi('pointProvider')}>
                        {tAi(`providers.${p.provider as AiProvider}`)}
                      </TableCell>
                      <TableCell data-label={tAi('pointModel')} className="whitespace-normal">
                        <span className="break-all">{p.model}</span>
                      </TableCell>
                      <TableCell data-label={t('input')}>
                        {value(p.input_micros_per_mtok)}
                      </TableCell>
                      <TableCell data-label={t('output')}>
                        {value(p.output_micros_per_mtok)}
                      </TableCell>
                      <TableCell data-label={t('cached')}>
                        {value(p.cached_input_micros_per_mtok)}
                      </TableCell>
                      <TableCell data-label={t('longTier')} className="whitespace-normal">
                        {p.long_threshold_tokens === null
                          ? '—'
                          : t('longRow', {
                              tokens: p.long_threshold_tokens,
                              input: value(p.long_input_micros_per_mtok),
                              output: value(p.long_output_micros_per_mtok),
                            })}
                      </TableCell>
                      <TableCell data-label={t('catalog')} className="whitespace-normal">
                        {p.catalog_input_micros_per_mtok === null
                          ? '—'
                          : `${value(p.catalog_input_micros_per_mtok)} / ${value(p.catalog_output_micros_per_mtok)}`}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-11"
                          disabled={pending}
                          onClick={() => setRemoving(p)}
                        >
                          {t('delete')}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}

            <form onSubmit={save} className="flex flex-col gap-3">
              <div className="grid gap-3 tab:grid-cols-2 desk:grid-cols-5">
                <label className="flex min-w-0 flex-col gap-1.5 font-semibold">
                  {tAi('pointProvider')}
                  <NativeSelect name="provider">
                    {AI_PROVIDERS.map((p) => (
                      <NativeSelectOption key={p} value={p}>
                        {tAi(`providers.${p}`)}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </label>
                <Field label={tAi('pointModel')} name="model" mode="text" required />
                <Field label={t('input')} name="input" required />
                <Field label={t('output')} name="output" required />
                <Field label={t('cached')} name="cached" />
              </div>
              <details>
                <summary className="min-h-11 cursor-pointer py-2.5 font-semibold">
                  {t('longTier')}
                </summary>
                <p className="mb-2 text-xs text-muted-foreground">{t('longHint')}</p>
                <div className="grid gap-3 tab:grid-cols-2 desk:grid-cols-4">
                  <Field label={t('longThreshold')} name="longThreshold" mode="numeric" />
                  <Field label={t('input')} name="longInput" />
                  <Field label={t('output')} name="longOutput" />
                  <Field label={t('cached')} name="longCached" />
                </div>
              </details>
              {error ? <Alert variant="danger">{tAi(`errors.${error}` as never)}</Alert> : null}
              <Button
                type="submit"
                className="self-start"
                disabled={pending}
                data-testid="ai-price-save"
              >
                {t('save')}
              </Button>
            </form>
          </div>
        </details>

        {removing ? (
          <ConfirmDialog
            title={tConfirm('title')}
            description={tConfirm('text', { model: removing.model })}
            confirmLabel={tConfirm('yes')}
            pending={pending}
            onClose={() => setRemoving(null)}
            onConfirm={() => remove(removing)}
          />
        ) : null}
      </CardContent>
    </Card>
  )
}
