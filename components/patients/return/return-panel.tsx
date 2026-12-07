'use client'
// Painel lateral da fila de retorno (tarefa 1.13): contato pelo WhatsApp ou telefone, próximo
// contato, ficha, agendar atendimento e registro de contato. Tudo que grava só aparece com
// patients.edit; as ações conferem de novo no servidor e na RLS.
import { MessageCircle, Phone } from 'lucide-react'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { useActionState, useId } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import type { ContactLabel } from '@/lib/patients/return-queue'
import { logContact, setNextContact } from '@/lib/patients/return-actions'
import {
  INITIAL_RETURN_STATE,
  RETURN_CHANNELS,
  RETURN_OUTCOME_MAX,
  type ReturnState,
} from '@/lib/patients/return-schema'
import type { ReturnBucket } from '@/lib/patients/return'

export type ReturnRow = {
  id: string
  name: string
  phone: string | null
  /** `tel:` do telefone; nulo sem telefone. */
  phoneHref: string | null
  /** Conversa do WhatsApp; nulo sem telefone válido. */
  whatsappHref: string | null
  days: number
  bucket: ReturnBucket
  has_future_appointment: boolean
  nextContactOn: string | null
  contact: ContactLabel
}

const shortDate = (day: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  )

export function ReturnPanel({
  row,
  today,
  canWrite,
  canSchedule,
  onSchedule,
  onClose,
}: {
  row: ReturnRow
  /** Hoje no fuso da clínica (mínimo do próximo contato). */
  today: string
  canWrite: boolean
  canSchedule: boolean
  onSchedule: () => void
  onClose: () => void
}) {
  const t = useTranslations('patients.return')
  const locale = useLocale()
  const clinic = useRenderedClinic()
  const channelId = useId()
  const outcomeId = useId()
  const dayId = useId()

  const [contactState, contactAction, contactPending] = useActionState<ReturnState, FormData>(
    async (previous, form) => {
      try {
        return await logContact(clinic, previous, form)
      } catch {
        return { ...INITIAL_RETURN_STATE, error: 'generic' }
      }
    },
    INITIAL_RETURN_STATE,
  )
  const [nextState, nextAction, nextPending] = useActionState<ReturnState, FormData>(
    async (previous, form) => {
      try {
        return await setNextContact(clinic, previous, form)
      } catch {
        return { ...INITIAL_RETURN_STATE, error: 'generic' }
      }
    },
    INITIAL_RETURN_STATE,
  )

  const errorText = (key: string | undefined | null) =>
    key
      ? t.has(`errors.${key}` as never)
        ? t(`errors.${key}` as never)
        : t('errors.generic')
      : null

  const daysText = row.days === 0 ? t('visitedToday') : t('daysAgo', { days: row.days })
  const contactText =
    row.contact.kind === 'none'
      ? t('contact.none')
      : row.contact.kind === 'today'
        ? t('contact.today')
        : t('contact.days', { days: row.contact.days })

  return (
    <SidePanel
      open
      onClose={onClose}
      title={row.name}
      subtitle={[t(`bucket.${row.bucket}` as never), daysText].join(' · ')}
      cancelLabel={t('panel.close')}
    >
      <div className="flex flex-col gap-6" data-testid="return-panel">
        <p className="text-muted-foreground">{contactText}</p>

        <div className="flex flex-wrap gap-2">
          {row.whatsappHref ? (
            <Button asChild variant="outline">
              <a
                href={row.whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="return-whatsapp"
              >
                <MessageCircle aria-hidden="true" />
                {t('panel.whatsapp')}
              </a>
            </Button>
          ) : null}
          {row.phoneHref ? (
            <Button asChild variant="outline">
              <a href={row.phoneHref} data-testid="return-call">
                <Phone aria-hidden="true" />
                {t('panel.call')}
              </a>
            </Button>
          ) : null}
          <Button asChild variant="outline">
            <Link href={`/pacientes/${row.id}`} data-testid="return-record">
              {t('panel.data')}
            </Link>
          </Button>
          {canSchedule ? (
            <Button type="button" variant="outline" onClick={onSchedule}>
              {t('panel.schedule')}
            </Button>
          ) : null}
        </div>
        {row.phone ? null : <p className="text-xs text-muted-foreground">{t('panel.noPhone')}</p>}

        <section className="flex flex-col gap-2">
          <h3 className="font-heading font-semibold text-foreground">{t('panel.nextTitle')}</h3>
          <p className="text-muted-foreground">
            {row.nextContactOn
              ? t('nextContact', { date: shortDate(row.nextContactOn, locale) })
              : t('panel.nextEmpty')}
          </p>
          {canWrite ? (
            <>
              <form
                action={nextAction}
                onSubmit={keepValues(nextAction)}
                className="flex flex-wrap items-end gap-2"
              >
                <input type="hidden" name="patient_id" value={row.id} />
                <Field className="min-w-0 flex-1 basis-44">
                  <FieldLabel htmlFor={dayId}>{t('panel.nextTitle')}</FieldLabel>
                  <Input
                    id={dayId}
                    type="date"
                    name="day"
                    defaultValue={row.nextContactOn ?? ''}
                    min={today}
                    aria-invalid={nextState.fieldErrors.day ? true : undefined}
                  />
                  <FieldDescription>{t('panel.nextHint')}</FieldDescription>
                  {nextState.fieldErrors.day ? (
                    <FieldError>{errorText(nextState.fieldErrors.day)}</FieldError>
                  ) : null}
                </Field>
                <Button type="submit" disabled={nextPending} data-testid="return-mark-next">
                  {t('panel.markNext')}
                </Button>
              </form>
              {row.nextContactOn ? (
                <form action={nextAction} onSubmit={keepValues(nextAction)}>
                  <input type="hidden" name="patient_id" value={row.id} />
                  <input type="hidden" name="day" value="" />
                  <Button type="submit" variant="link" disabled={nextPending}>
                    {t('panel.clearNext')}
                  </Button>
                </form>
              ) : null}
            </>
          ) : null}
          {nextState.error ? (
            <Alert variant="danger" data-testid="return-next-error">
              {errorText(nextState.error)}
            </Alert>
          ) : null}
          {nextState.ok ? (
            <Alert variant="ok" role="status">
              {t('panel.nextSaved')}
            </Alert>
          ) : null}
        </section>

        {canWrite ? (
          <section className="flex flex-col gap-3 border-t pt-5">
            <h3 className="font-heading font-semibold text-foreground">
              {t('panel.registerTitle')}
            </h3>
            <form
              action={contactAction}
              onSubmit={keepValues(contactAction)}
              className="flex flex-col gap-4"
            >
              <input type="hidden" name="patient_id" value={row.id} />
              <Field>
                <FieldLabel htmlFor={channelId}>{t('panel.channel')}</FieldLabel>
                <NativeSelect
                  id={channelId}
                  name="channel"
                  defaultValue="whatsapp"
                  aria-invalid={contactState.fieldErrors.channel ? true : undefined}
                >
                  {RETURN_CHANNELS.map((channel) => (
                    <NativeSelectOption key={channel} value={channel}>
                      {t(`panel.channels.${channel}` as never)}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                {contactState.fieldErrors.channel ? (
                  <FieldError>{errorText(contactState.fieldErrors.channel)}</FieldError>
                ) : null}
              </Field>
              <Field>
                <FieldLabel htmlFor={outcomeId}>{t('panel.outcome')}</FieldLabel>
                <Textarea
                  id={outcomeId}
                  name="outcome"
                  maxLength={RETURN_OUTCOME_MAX}
                  aria-invalid={contactState.fieldErrors.outcome ? true : undefined}
                />
                <FieldDescription>{t('panel.outcomeHint')}</FieldDescription>
                {contactState.fieldErrors.outcome ? (
                  <FieldError>{errorText(contactState.fieldErrors.outcome)}</FieldError>
                ) : null}
              </Field>
              {contactState.error ? (
                <Alert variant="danger" data-testid="return-contact-error">
                  {errorText(contactState.error)}
                </Alert>
              ) : null}
              {contactState.ok ? (
                <Alert variant="ok" role="status">
                  {t('panel.registered')}
                </Alert>
              ) : null}
              <Button
                type="submit"
                disabled={contactPending}
                className="self-start"
                data-testid="return-register"
              >
                {t('panel.register')}
              </Button>
            </form>
          </section>
        ) : null}
      </div>
    </SidePanel>
  )
}
