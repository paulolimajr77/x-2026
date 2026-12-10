'use client'
// Pagamento para marcar (1.35) no Agendar: com a regra ligada, a marcação avulsa nasce Aguardando
// pagamento. Aqui a pessoa pode receber agora (escolher a forma já é receber) ou, com a permissão,
// marcar sem pagamento com justificativa; os dois nunca juntos. Quem decide a situação é o banco.
import { useTranslations } from 'next-intl'
import { methodChoices, money, type MethodOption, type Money } from '@/components/finance/shared'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { depositFor, type BookingPaymentRule } from '@/lib/agenda/booking-payment'
import { formatInstant } from '@/lib/dates'
import { useNowIso } from '../use-now'

/** O que a clínica configurou e o que quem agenda pode fazer. */
export type BookingOptions = {
  rule: BookingPaymentRule
  /** Pode usar "Marcar sem pagamento" (agenda.book_without_payment). */
  canBookWithoutPayment: boolean
  /** Formas de pagamento da clínica (só as aceitas se oferecem). */
  methods: MethodOption[]
  timezone: string
}

export type BookingChoice = { method: string; without: boolean; note: string }
export const NO_BOOKING_CHOICE: BookingChoice = { method: '', without: false, note: '' }
const NOTE_MIN = 5
const NOTE_MAX = 200

/** A regra vale na cobrança avulsa e em "Cobrança a definir" (que só marca com a exceção). */
const bookingApplies = (booking: BookingOptions | undefined, chargeKind: string) =>
  !!booking && booking.rule.mode !== 'off' && (chargeKind === 'single' || chargeKind === 'pending')

/** "Marcar sem pagamento" sem a justificativa: o envio espera. */
export const bookingBlocks = (
  booking: BookingOptions | undefined,
  chargeKind: string,
  choice: BookingChoice,
) => bookingApplies(booking, chargeKind) && choice.without && choice.note.trim().length < NOTE_MIN

export function BookingSection({
  booking,
  chargeKind,
  priceCents,
  format,
  choice,
  onChoice,
  methodError,
  noteError,
}: {
  /** Ausente = sem a regra. */
  booking: BookingOptions | undefined
  chargeKind: string
  /** O preço da marcação; nulo para quem não vê valores ou sem preço de tabela. */
  priceCents: number | null
  format: Money
  choice: BookingChoice
  onChoice: (choice: BookingChoice) => void
  methodError: string | null
  noteError: string | null
}) {
  const t = useTranslations('agenda.schedule.booking')
  const nowIso = useNowIso()
  const te = useTranslations('agenda.schedule.errors')
  if (!booking || !bookingApplies(booking, chargeKind)) return null
  const { rule } = booking
  const pendingCharge = chargeKind === 'pending'
  const methods = methodChoices(booking.methods, null)
  const until = nowIso
    ? formatInstant(
        new Date(Date.parse(nowIso) + rule.holdMinutes * 60_000),
        format.locale,
        booking.timezone,
        'time',
      )
    : null
  const deposit =
    rule.mode === 'deposit' && rule.depositPercent !== null && priceCents !== null
      ? depositFor(priceCents, rule.depositPercent)
      : null
  const notice =
    priceCents === null
      ? t('noAmountNotice')
      : deposit
        ? t('depositNotice', {
            amount: money(deposit.depositCents, format),
            percent: rule.depositPercent ?? 0,
            total: money(priceCents, format),
          })
        : t('fullNotice', { amount: money(priceCents, format) })

  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="schedule-booking">
      {pendingCharge ? (
        <Alert variant="warn" data-testid="pending-payment-banner">
          {te('pendingChargeNeedsException')}
        </Alert>
      ) : (
        <Alert variant="warn" data-testid="pending-payment-banner">
          <p className="font-bold">{t('title')}</p>
          <p>{notice}</p>
          <p>{until ? t('holdNotice', { time: until }) : t('holdNoticeNoTime')}</p>
        </Alert>
      )}
      {!pendingCharge ? (
        <Field data-invalid={methodError ? true : undefined}>
          <FieldLabel htmlFor="booking-pay-now">{t('now')}</FieldLabel>
          <NativeSelect
            id="booking-pay-now"
            data-testid="pay-now-method"
            value={choice.method}
            disabled={methods.length === 0}
            onChange={(e) => onChoice({ method: e.target.value, without: false, note: '' })}
          >
            <NativeSelectOption value="">{t('nowNone')}</NativeSelectOption>
            {methods.map((m) => (
              <NativeSelectOption key={m.key} value={m.key}>
                {m.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {methods.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noMethod')}</p>
          ) : null}
          {methodError ? <FieldError>{methodError}</FieldError> : null}
        </Field>
      ) : null}
      {booking.canBookWithoutPayment ? (
        <div className="flex min-w-0 flex-col gap-2">
          <Button
            type="button"
            variant="outline"
            data-testid="book-without-payment"
            aria-pressed={choice.without}
            className="h-auto min-h-11 w-full justify-start py-2 text-left whitespace-normal"
            onClick={() =>
              onChoice({
                method: '',
                without: !choice.without,
                note: choice.without ? '' : choice.note,
              })
            }
          >
            {t('without')}
          </Button>
          {choice.without ? (
            <Field data-invalid={noteError ? true : undefined}>
              <FieldLabel htmlFor="booking-note">{t('note')}</FieldLabel>
              <Textarea
                id="booking-note"
                data-testid="without-payment-note"
                rows={2}
                maxLength={NOTE_MAX}
                value={choice.note}
                placeholder={t('notePlaceholder')}
                aria-invalid={noteError ? true : undefined}
                onChange={(e) => onChoice({ ...choice, note: e.target.value })}
              />
              <p className="text-sm text-muted-foreground">{t('withoutHint')}</p>
              {noteError ? <FieldError>{noteError}</FieldError> : null}
            </Field>
          ) : null}
        </div>
      ) : null}
      {choice.method && !pendingCharge ? (
        <input type="hidden" name="paid_now_method" value={choice.method} />
      ) : null}
      {choice.without ? (
        <input type="hidden" name="without_payment_note" value={choice.note.trim()} />
      ) : null}
    </div>
  )
}
