'use client'
// O que a IA pode citar de preço (2.13): desconto máximo e menor preço. É da clínica (vale para
// todos os agentes) e grava na hora, por set_promise_limits, com versão nova.
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Field, FieldDescription } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { setPromiseLimits } from '@/lib/ai/agents/actions'
import { centsToInput, parseMoneyInput, type MoneyLocale } from '@/lib/money'
import { useAgentError } from '../use-agent-error'
import { FieldTitle, fieldId } from './parts'

export type PromiseLimits = { maxDiscountPercent: number; minPriceCents: number | null }

const asText = (limits: PromiseLimits) => ({
  percent: String(limits.maxDiscountPercent),
  min: limits.minPriceCents === null ? '' : centsToInput(limits.minPriceCents),
})

export function PromiseCard({
  limits,
  currency,
  canEdit,
}: {
  limits: PromiseLimits
  currency: string
  canEdit: boolean
}) {
  const t = useTranslations('agents.full.safety')
  const message = useAgentError()
  const clinic = useRenderedClinic()
  const router = useRouter()
  const moneyLocale: MoneyLocale = useLocale() === 'pt-PT' ? 'pt-PT' : 'pt-BR'
  const [saved, setSaved] = useState(asText(limits))
  const [percent, setPercent] = useState(saved.percent)
  const [min, setMin] = useState(saved.min)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  // A página relê os limites depois de gravar; se vieram valores novos (de outra pessoa ou do
  // refresh), a tela acompanha. Só quando as props mudam: gravar não volta ao valor antigo.
  const key = `${limits.maxDiscountPercent}|${limits.minPriceCents}`
  const [seen, setSeen] = useState(key)
  if (seen !== key) {
    const fresh = asText(limits)
    setSeen(key)
    setSaved(fresh)
    setPercent(fresh.percent)
    setMin(fresh.min)
  }

  const percentValue = /^\d{1,3}$/.test(percent.trim()) ? Number(percent) : null
  const minCents = min.trim() === '' ? null : parseMoneyInput(min, moneyLocale)
  const invalid =
    percentValue === null || percentValue > 100 || (min.trim() !== '' && minCents === null)
  const unchanged = percent.trim() === saved.percent && min.trim() === saved.min

  const save = () => {
    if (percentValue === null) return
    setError(null)
    startTransition(async () => {
      const result = await setPromiseLimits(clinic, percentValue, minCents)
      if (!result.ok) return setError(message(result.error))
      setSaved({ percent: percent.trim(), min: min.trim() })
      startTransition(() => router.refresh())
    })
  }

  return (
    <Card className="gap-4 p-5">
      <h3 className="text-lg font-bold text-ink">{t('promise')}</h3>
      <Field>
        <FieldTitle
          htmlFor={fieldId('promiseDiscount')}
          label={t('promiseDiscount')}
          help={t('promiseDiscountHelp')}
        />
        <Input
          id={fieldId('promiseDiscount')}
          inputMode="numeric"
          value={percent}
          maxLength={3}
          disabled={!canEdit || pending}
          onChange={(e) => setPercent(e.target.value)}
        />
      </Field>
      <Field>
        <FieldTitle
          htmlFor={fieldId('promiseMin')}
          label={t('promiseMin', { currency })}
          help={t('promiseMinHelp')}
        />
        <Input
          id={fieldId('promiseMin')}
          inputMode="decimal"
          value={min}
          disabled={!canEdit || pending}
          onChange={(e) => setMin(e.target.value)}
        />
        <FieldDescription>{t('promiseHint')}</FieldDescription>
      </Field>
      {error ? <Alert variant="danger">{error}</Alert> : null}
      {canEdit ? (
        <div className="flex justify-end">
          <Button type="button" disabled={pending || invalid || unchanged} onClick={save}>
            {t('promiseSave')}
          </Button>
        </div>
      ) : null}
    </Card>
  )
}
