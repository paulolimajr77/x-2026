'use client'
// Pagamento para marcar (1.35): Desligado, Sinal (% do valor) ou Pagamento cheio; a espera pelo
// pagamento em minutos e o que se perde ao desmarcar fora do prazo (só com Sinal).
import { useTranslations } from 'next-intl'
import { useId, useState, useTransition } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  HOLD_MAX_MINUTES,
  HOLD_MIN_MINUTES,
  type BookingMode,
  type BookingPaymentRule,
  type Forfeit,
} from '@/lib/agenda/booking-payment'
import { setBookingPayment } from '@/lib/clinic/hours-actions'

const MODES: readonly BookingMode[] = ['off', 'deposit', 'full']
const FORFEITS: readonly Forfeit[] = ['full', 'deposit']

/** Campo vazio ou não numérico vira NaN: o servidor recusa, não ignora. */
const toNumber = (text: string) => (text.trim() === '' ? Number.NaN : Number(text))

export function BookingPaymentCard({
  rule,
  canEdit,
}: {
  rule: BookingPaymentRule
  canEdit: boolean
}) {
  const t = useTranslations('hours.bookingPayment')
  const te = useTranslations('hours.errors')
  const clinic = useRenderedClinic()
  const id = useId()
  const [mode, setMode] = useState<BookingMode>(rule.mode)
  const [percent, setPercent] = useState(String(rule.depositPercent ?? ''))
  const [hold, setHold] = useState(String(rule.holdMinutes))
  const [forfeit, setForfeit] = useState<Forfeit>(rule.forfeit)
  const [result, setResult] = useState<{ error: string | null } | null>(null)
  const [pending, startTransition] = useTransition()

  const save = () => {
    setResult(null)
    startTransition(async () => {
      let error: string | null
      try {
        error = (
          await setBookingPayment(clinic, {
            mode,
            percent: mode === 'deposit' ? toNumber(percent) : null,
            holdMinutes: toNumber(hold),
            forfeit,
          })
        ).error
      } catch {
        error = 'generic'
      }
      setResult({ error })
    })
  }

  return (
    <Card data-testid="booking-payment-card" className="min-w-0">
      <CardContent className="flex flex-col gap-3">
        <h2 className="text-[1.1em] font-semibold">{t('title')}</h2>
        <p className="text-sm text-muted-foreground">{t('intro')}</p>
        <Field>
          <FieldLabel id={`${id}-mode`}>{t('mode')}</FieldLabel>
          <RadioGroup
            data-testid="booking-mode"
            aria-labelledby={`${id}-mode`}
            value={mode}
            disabled={!canEdit}
            onValueChange={(next) => setMode(next as BookingMode)}
          >
            {MODES.map((value) => (
              <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3">
                <RadioGroupItem value={value} />
                <span>{t(`modes.${value}`)}</span>
              </label>
            ))}
          </RadioGroup>
          {mode === 'off' ? <FieldDescription>{t('offHint')}</FieldDescription> : null}
        </Field>
        {mode === 'deposit' ? (
          <Field>
            <FieldLabel htmlFor={`${id}-percent`}>{t('percent')}</FieldLabel>
            <Input
              id={`${id}-percent`}
              data-testid="booking-deposit-percent"
              type="number"
              inputMode="numeric"
              min={1}
              max={100}
              step={1}
              value={percent}
              disabled={!canEdit}
              onChange={(e) => setPercent(e.target.value)}
              className="max-w-32"
            />
            <FieldDescription>{t('percentHint')}</FieldDescription>
          </Field>
        ) : null}
        <Field>
          <FieldLabel htmlFor={`${id}-hold`}>{t('hold')}</FieldLabel>
          <Input
            id={`${id}-hold`}
            data-testid="booking-hold-minutes"
            type="number"
            inputMode="numeric"
            min={HOLD_MIN_MINUTES}
            max={HOLD_MAX_MINUTES}
            step={1}
            value={hold}
            disabled={!canEdit}
            onChange={(e) => setHold(e.target.value)}
            className="max-w-32"
          />
          <FieldDescription>{t('holdHint')}</FieldDescription>
        </Field>
        {mode === 'deposit' ? (
          <Field>
            <FieldLabel id={`${id}-forfeit`}>{t('forfeit')}</FieldLabel>
            <RadioGroup
              data-testid="booking-forfeit"
              aria-labelledby={`${id}-forfeit`}
              value={forfeit}
              disabled={!canEdit}
              onValueChange={(next) => setForfeit(next as Forfeit)}
            >
              {FORFEITS.map((value) => (
                <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3">
                  <RadioGroupItem value={value} />
                  <span>{t(value === 'deposit' ? 'forfeitDeposit' : 'forfeitFull')}</span>
                </label>
              ))}
            </RadioGroup>
          </Field>
        ) : null}
        {result?.error ? (
          <Alert variant="danger">
            {te.has(result.error as never) ? te(result.error as never) : te('generic')}
          </Alert>
        ) : result ? (
          <Alert variant="ok" role="status">
            {t('saved')}
          </Alert>
        ) : null}
        {canEdit ? (
          <div>
            <Button
              type="button"
              variant="outline"
              data-testid="booking-payment-save"
              disabled={pending}
              onClick={save}
            >
              {t('save')}
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
