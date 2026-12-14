'use client'
// Lista de modelos com busca: o catálogo do provedor (com preços) ou os que a chave libera. Só o
// provedor próprio aceita digitar.
import { CheckIcon, ChevronsUpDownIcon } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { isModelId } from '@/lib/ai/catalog'
import { pickerModels, usesCatalog } from '@/lib/ai/catalog-sync/picker'
import { formatUsdPerMtok } from '@/lib/ai/catalog-sync/price-label'
import { POINTS, type AiPoint } from '@/lib/ai/points'
import type { CredentialOption } from './view'

export function ModelPicker({
  label,
  credential,
  value,
  onChange,
  point,
  testId,
}: {
  /** Nome acessível do botão. */
  label: string
  credential: CredentialOption | undefined
  value: string
  onChange: (model: string) => void
  /** Sem uso = modelo padrão (lista inteira). */
  point?: AiPoint
  testId: string
}) {
  const t = useTranslations('aiSettings.picker')
  const locale = useLocale()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [all, setAll] = useState(false)
  const specialist = Boolean(point && POINTS[point].specialist)
  const models = credential?.models ?? []
  const provider = credential?.provider ?? ''
  const catalog = credential?.catalog ?? []
  const priced = usesCatalog(provider, point, catalog)
  const usable = pickerModels({ provider, point, catalog, keyModels: models, showAll: all })
  const typed = query.trim()
  const wanted = typed.toLowerCase()
  const shown = usable.filter(
    (m) => m.model.toLowerCase().includes(wanted) || m.name.toLowerCase().includes(wanted),
  )
  const canType = credential?.provider === 'custom' && isModelId(typed) && !models.includes(typed)

  const pick = (model: string) => {
    onChange(model)
    setOpen(false)
    setQuery('')
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        type="button"
        disabled={!credential}
        aria-label={label}
        aria-haspopup="listbox"
        data-testid={testId}
        className="flex min-h-10 w-full min-w-0 items-center justify-between gap-2 rounded-lg border bg-card px-3 text-left max-desk:min-h-11 disabled:cursor-not-allowed disabled:opacity-55"
      >
        <span className="truncate">{value || t('choose')}</span>
        <ChevronsUpDownIcon aria-hidden="true" className="size-4 flex-none" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(22rem,calc(100vw-2rem))]">
        <Input
          type="search"
          autoComplete="off"
          aria-label={t('search')}
          placeholder={t('search')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div
          role="listbox"
          aria-label={t('models')}
          className="flex max-h-60 flex-col overflow-auto"
        >
          {canType ? (
            <button
              type="button"
              role="option"
              aria-selected={false}
              onClick={() => pick(typed)}
              className="min-h-11 rounded-lg px-2.5 text-left break-all hover:bg-muted"
            >
              {t('use', { model: typed })}
            </button>
          ) : null}
          {shown.map(({ model, name, input, output, tools }) => (
            <button
              key={model}
              type="button"
              role="option"
              aria-selected={model === value}
              onClick={() => pick(model)}
              className="flex min-h-10 flex-none items-center justify-between gap-2 rounded-lg px-2.5 text-left break-all hover:bg-muted max-desk:min-h-11 aria-selected:bg-primary-soft aria-selected:font-bold aria-selected:text-primary-ink"
            >
              {priced ? (
                <span className="flex min-w-0 flex-col py-1">
                  <span>{name}</span>
                  <span className="text-xs font-normal text-muted-foreground">
                    {input === null || output === null
                      ? t('noPrice')
                      : t('price', {
                          input: formatUsdPerMtok(input, locale) ?? '',
                          output: formatUsdPerMtok(output, locale) ?? '',
                        })}
                    {tools ? ` · ${t('tools')}` : null}
                  </span>
                </span>
              ) : (
                model
              )}
              {model === value ? (
                <CheckIcon aria-hidden="true" className="size-4 flex-none" />
              ) : null}
            </button>
          ))}
        </div>
        <p className="px-2.5 text-xs text-muted-foreground">
          {priced
            ? t('catalogCount', { shown: shown.length, total: usable.length })
            : t('count', {
                shown: shown.length,
                total: models.length,
                key: credential?.label ?? '',
              })}
        </p>
        {specialist ? (
          <div className="flex flex-col gap-1.5 border-t pt-2">
            <p className="text-xs text-muted-foreground">{t('specialistHint')}</p>
            <label className="flex min-h-11 items-center justify-between gap-2">
              {t('showAll')}
              <Switch checked={all} onCheckedChange={setAll} />
            </label>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
