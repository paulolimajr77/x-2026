'use client'
// Página pública do cadastro pelo paciente (1.12). Primeiro o consentimento; só depois o
// formulário, que vem VAZIO: nada que a clínica já tem aparece aqui.
import { useTranslations } from 'next-intl'
import { useActionState, useId, useState } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import type { CountryCode } from '@/lib/country'
import { INITIAL_INTAKE_STATE, type IntakeField } from '@/lib/patients/intake-data'
import { submitIntake } from '@/lib/patients/intake-public-actions'
import { GENDERS } from '@/lib/patients/schema'

const CLOSED = ['link_used', 'link_expired', 'link_revoked', 'link_invalid']

export function IntakeForm({
  token,
  clinic,
  country,
  today,
}: {
  token: string
  clinic: string
  country: CountryCode
  today: string
}) {
  const t = useTranslations('intake')
  const tp = useTranslations('patients')
  const id = useId()
  const [accepted, setAccepted] = useState(false)
  const [started, setStarted] = useState(false)
  // Sem escolha, o tipo de pagador que a clínica já tem não muda.
  const [kind, setKind] = useState<'' | 'person' | 'company'>('')
  const company = kind === 'company'
  const [state, dispatch, pending] = useActionState(
    submitIntake.bind(null, token),
    INITIAL_INTAKE_STATE,
  )

  if (state.ok) {
    return (
      <section className="flex flex-col gap-2" role="status" data-testid="intake-done">
        <h2 className="text-lg font-bold text-ink">{t('doneTitle')}</h2>
        <p>{t('done', { clinic })}</p>
      </section>
    )
  }
  if (state.error && CLOSED.includes(state.error)) {
    return (
      <section className="flex flex-col gap-2" role="alert" data-testid="intake-closed">
        <h2 className="text-lg font-bold text-ink">{t('closedTitle')}</h2>
        <p>{t(`closed.${state.error as 'link_used'}`)}</p>
        <p>{t('askAgain', { clinic })}</p>
      </section>
    )
  }

  if (!started) {
    return (
      <section className="flex flex-col gap-4" data-testid="intake-consent">
        <h2 className="text-lg font-bold text-ink">{t('consentTitle')}</h2>
        <p>{t(`consent.${country}`, { clinic })}</p>
        <p className="text-xs text-muted-foreground">{t('provisional')}</p>
        <Alert variant="warn">{t(`emergency.${country}`)}</Alert>
        <Label className="flex min-h-11 items-center gap-3">
          <Checkbox checked={accepted} onCheckedChange={(v) => setAccepted(v === true)} />
          {t('accept')}
        </Label>
        <Button type="button" disabled={!accepted} onClick={() => setStarted(true)}>
          {t('continue')}
        </Button>
      </section>
    )
  }

  const errorOf = (name: string) => {
    const code = state.fieldErrors[name]
    if (!code) return null
    return tp.has(`errors.${code}` as never) ? tp(`errors.${code}` as never) : tp('errors.generic')
  }
  const field = (
    name: IntakeField,
    label: string,
    control: (props: {
      id: string
      name: string
      'aria-invalid': boolean | undefined
    }) => React.ReactNode,
  ) => {
    const error = errorOf(name)
    return (
      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor={`${id}-${name}`}>{label}</FieldLabel>
        {control({ id: `${id}-${name}`, name, 'aria-invalid': error ? true : undefined })}
        {error ? <FieldError>{error}</FieldError> : null}
      </Field>
    )
  }
  const input = (
    name: IntakeField,
    label: string,
    props: React.ComponentProps<typeof Input> = {},
  ) => field(name, label, (control) => <Input maxLength={120} {...props} {...control} />)
  const block = (title: string, children: React.ReactNode) => (
    <fieldset className="flex min-w-0 flex-col gap-4">
      <legend className="mb-3 font-bold text-ink">{title}</legend>
      {children}
    </fieldset>
  )
  const date = { type: 'date', min: '1900-01-01', max: today } as const
  const phone = { type: 'tel', inputMode: 'tel', maxLength: 30 } as const
  const email = { type: 'email', maxLength: 254 } as const

  return (
    <form
      action={dispatch}
      onSubmit={keepValues(dispatch)}
      className="flex flex-col gap-6"
      data-testid="intake-form"
    >
      <input type="hidden" name="consent" value="on" />
      <p className="text-sm text-muted-foreground">{t('formHint')}</p>
      {state.error ? (
        <Alert variant="danger">{t(`errors.${state.error as 'generic'}`)}</Alert>
      ) : null}

      {block(
        tp('form.sections.personal'),
        <>
          {input('preferred_name', tp('form.fields.preferredName'), { maxLength: 60 })}
          {input('birth_date', tp('form.fields.birthDate'), date)}
          {input('tax_id', tp(country === 'PT' ? 'form.fields.taxIdNif' : 'form.fields.taxIdCpf'), {
            maxLength: 20,
          })}
          {field('gender', tp('form.fields.gender'), (control) => (
            <NativeSelect {...control} defaultValue="">
              <NativeSelectOption value="">{tp('form.select')}</NativeSelectOption>
              {GENDERS.map((key) => (
                <NativeSelectOption key={key} value={key}>
                  {tp(`form.genders.${key}`)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          ))}
          {input('occupation', tp('form.fields.occupation'), { maxLength: 80 })}
          {input('email', tp('form.fields.email'), email)}
        </>,
      )}

      {block(
        tp('form.sections.address'),
        <>
          {input('postal_code', tp('form.fields.postalCode'), { maxLength: 12 })}
          {input('street', tp('form.fields.street'))}
          {input('street_number', tp('form.fields.streetNumber'), { maxLength: 20 })}
          {input('complement', tp('form.fields.complement'), { maxLength: 80 })}
          {input('district', tp('form.fields.district'), { maxLength: 80 })}
          {input('city', tp('form.fields.city'), { maxLength: 80 })}
          {input('state', tp('form.fields.state'), { maxLength: 60 })}
        </>,
      )}

      {block(
        tp('form.sections.emergency'),
        <>
          {input('emergency_name', tp('form.fields.emergencyName'))}
          {input('emergency_phone', tp('form.fields.emergencyPhone'), phone)}
        </>,
      )}

      {block(
        tp('form.sections.billing'),
        <>
          {field('billing_kind', tp('form.fields.billingKind'), (control) => (
            <NativeSelect
              {...control}
              value={kind}
              onChange={(e) => setKind(e.target.value as typeof kind)}
            >
              <NativeSelectOption value="">{tp('form.select')}</NativeSelectOption>
              <NativeSelectOption value="person">
                {tp('form.fields.billingPerson')}
              </NativeSelectOption>
              <NativeSelectOption value="company">
                {tp('form.fields.billingCompany')}
              </NativeSelectOption>
            </NativeSelect>
          ))}
          {input(
            'billing_name',
            tp(company ? 'form.fields.billingCompanyName' : 'form.fields.billingName'),
          )}
          {input(
            'billing_tax_id',
            tp(
              country === 'PT'
                ? 'form.fields.billingNif'
                : company
                  ? 'form.fields.billingCnpj'
                  : 'form.fields.billingCpf',
            ),
            { maxLength: 20 },
          )}
          {input(
            'billing_email',
            tp(company ? 'form.fields.billingCompanyEmail' : 'form.fields.billingEmail'),
            email,
          )}
          {company ? null : input('billing_phone', tp('form.fields.billingPhone'), phone)}
          {company ? null : input('billing_birth_date', tp('form.fields.billingBirthDate'), date)}
        </>,
      )}

      <Button type="submit" disabled={pending}>
        {pending ? t('sending') : t('send')}
      </Button>
    </form>
  )
}
