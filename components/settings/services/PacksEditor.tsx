'use client'
// Packs do serviço de pacote (tarefas 1.10c e 1.33): número de sessões e valor do pack, e só isso.
// Ao lado, só como informação, o valor aproximado de cada sessão (a última leva os centavos que
// sobram). Na Nova venda escolhe-se um pack e sessões e valor vêm prontos. Pelo menos um pack ligado.
import { ArrowDown, ArrowUp, Plus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { formatMoney, parseMoneyInput, type Currency, type MoneyLocale } from '@/lib/money'
import { MAX_ACTIVE_PACKS } from '@/lib/services/packs'
import type { DraftPack } from '@/lib/services/schema'
import { Switch, TextInput } from './Inputs'

type Props = {
  packs: DraftPack[]
  onChange: (packs: DraftPack[]) => void
  currency: Currency
  locale: MoneyLocale
  symbol: string
  error: string | null
}

export function PacksEditor({ packs, onChange, currency, locale, symbol, error }: Props) {
  const t = useTranslations('services.fields.packs')
  // Desligar um pack pede confirmação (regra do dono, 05/12): guarda qual está sendo desligado.
  const [turningOff, setTurningOff] = useState<number | null>(null)
  // Remover um pack já guardado também pede confirmação; pack novo sai sem janela.
  const [removing, setRemoving] = useState<number | null>(null)
  const set = (index: number, changes: Partial<DraftPack>) =>
    onChange(packs.map((p, i) => (i === index ? { ...p, ...changes } : p)))
  const move = (index: number, delta: -1 | 1) => {
    const next = [...packs]
    const [item] = next.splice(index, 1)
    next.splice(index + delta, 0, item)
    onChange(next)
  }
  const noActivePack = !packs.some((p) => p.active)

  return (
    <section className="flex flex-col gap-3" aria-label={t('title')} data-testid="packs-editor">
      <div>
        <h5 className="text-sm font-semibold text-ink">{t('title')}</h5>
        <p className="text-xs text-muted-foreground">{t('hint')}</p>
      </div>
      {noActivePack ? (
        <p role="status" className="text-xs font-semibold text-warn">
          {t('needPack')}
        </p>
      ) : null}
      {packs.map((pack, index) => {
        const sessions = /^\d{1,3}$/.test(pack.sessions.trim()) ? Number(pack.sessions) : NaN
        const total = parseMoneyInput(pack.total, locale)
        const perSession =
          sessions >= 2 && total !== null && total > 0
            ? formatMoney(Math.floor(total / sessions), currency, locale)
            : null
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
                  onClick={() =>
                    pack.id ? setRemoving(index) : onChange(packs.filter((_, i) => i !== index))
                  }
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
            {perSession ? (
              <p
                className="mt-2 text-xs text-muted-foreground"
                data-testid={`pack-per-session-${index}`}
              >
                {t('perSession', { value: perSession })}
              </p>
            ) : null}
            <div className="mt-2">
              <Switch
                label={t('active')}
                checked={pack.active}
                onChange={(active) => (active ? set(index, { active }) : setTurningOff(index))}
              />
            </div>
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
          disabled={packs.length >= MAX_ACTIVE_PACKS}
          onClick={() => onChange([...packs, { sessions: '', total: '', active: true }])}
        >
          <Plus aria-hidden="true" />
          {t('add')}
        </Button>
      </div>
      {removing !== null ? (
        <ConfirmDialog
          testId="pack-remove-confirm"
          title={t('removeTitle')}
          description={t('removeText')}
          confirmLabel={t('removeConfirm')}
          onClose={() => setRemoving(null)}
          onConfirm={() => {
            onChange(packs.filter((_, i) => i !== removing))
            setRemoving(null)
          }}
        />
      ) : null}
      {turningOff !== null ? (
        <ConfirmDialog
          testId="pack-off-confirm"
          title={t('offTitle')}
          description={t('offText')}
          confirmLabel={t('offConfirm')}
          onClose={() => setTurningOff(null)}
          onConfirm={() => {
            set(turningOff, { active: false })
            setTurningOff(null)
          }}
        />
      ) : null}
    </section>
  )
}
