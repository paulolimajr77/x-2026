'use client'
// Packs prontos do serviço de pacote (tarefa 1.10c, parte C): sessões e valor de cada pack, com o
// desconto calculado ao lado. Na Nova venda escolhe-se um e quantidade e valor vêm prontos.
import { ArrowDown, ArrowUp, Plus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { PriceBreakdown } from '@/components/sales/price-breakdown'
import { Button } from '@/components/ui/button'
import { parseMoneyInput, type Currency, type MoneyLocale } from '@/lib/money'
import { MAX_ACTIVE_PACKS } from '@/lib/services/packs'
import type { DraftPack } from '@/lib/services/schema'
import { Switch, TextInput } from './Inputs'

type Props = {
  packs: DraftPack[]
  onChange: (packs: DraftPack[]) => void
  singleCents: number | null
  currency: Currency
  locale: MoneyLocale
  symbol: string
  error: string | null
}

export function PacksEditor({
  packs,
  onChange,
  singleCents,
  currency,
  locale,
  symbol,
  error,
}: Props) {
  const t = useTranslations('services.fields.packs')
  const set = (index: number, changes: Partial<DraftPack>) =>
    onChange(packs.map((p, i) => (i === index ? { ...p, ...changes } : p)))
  const move = (index: number, delta: -1 | 1) => {
    const next = [...packs]
    const [item] = next.splice(index, 1)
    next.splice(index + delta, 0, item)
    onChange(next)
  }
  const activeCount = packs.filter((p) => p.active).length

  return (
    <section className="flex flex-col gap-3" aria-label={t('title')} data-testid="packs-editor">
      <div>
        <h5 className="text-sm font-semibold text-ink">{t('title')}</h5>
        <p className="text-xs text-muted-foreground">{t('hint')}</p>
      </div>
      {packs.map((pack, index) => {
        const sessions = /^\d{1,3}$/.test(pack.sessions.trim()) ? Number(pack.sessions) : NaN
        const total = parseMoneyInput(pack.total, locale)
        const valid =
          singleCents !== null && singleCents > 0 && sessions >= 2 && total !== null && total > 0
        return (
          <div key={index} className="rounded-box border p-3" data-testid={`pack-${index}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-ink">{t('packN', { n: index + 1 })}</span>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('moveUp', { n: index + 1 })}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('moveDown', { n: index + 1 })}
                  disabled={index === packs.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="link"
                  size="xs"
                  className="text-danger"
                  onClick={() => onChange(packs.filter((_, i) => i !== index))}
                >
                  {t('remove')}
                </Button>
              </div>
            </div>
            <div className="mt-2 grid items-end gap-3 tab:grid-cols-2">
              <TextInput
                label={t('sessions')}
                value={pack.sessions}
                onChange={(value) => set(index, { sessions: value })}
                inputMode="numeric"
                maxLength={3}
                name={`pack-sessions-${index}`}
              />
              <TextInput
                label={t('total')}
                value={pack.total}
                onChange={(value) => set(index, { total: value })}
                prefix={symbol}
                inputMode="decimal"
                name={`pack-total-${index}`}
              />
            </div>
            <div className="mt-2">
              <Switch
                label={t('active')}
                checked={pack.active}
                onChange={(active) => set(index, { active })}
              />
            </div>
            {valid ? (
              <PriceBreakdown
                className="mt-2"
                singleCents={singleCents}
                qty={sessions}
                totalCents={total}
                currency={currency}
                locale={locale}
                source="pack"
                testId={`pack-breakdown-${index}`}
              />
            ) : null}
          </div>
        )
      })}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={activeCount >= MAX_ACTIVE_PACKS}
          onClick={() => onChange([...packs, { sessions: '', total: '', active: true }])}
        >
          <Plus aria-hidden="true" />
          {t('add')}
        </Button>
      </div>
    </section>
  )
}
