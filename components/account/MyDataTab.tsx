'use client'
import { useTranslations } from 'next-intl'
import { useId, useState } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { AccountFormState, UserProfile } from '@/lib/account/schema'
import { formStatus, type FormBinding } from './FormStatus'

const EMERGENCY = ['emergencyName', 'emergencyPhone'] as const
const ADDRESS = [
  'postalCode',
  'state',
  'city',
  'district',
  'street',
  'streetNumber',
  'complement',
] as const

function TextField({
  name,
  state,
  defaultValue,
  hint,
  ...props
}: {
  name: string
  state: AccountFormState
  hint?: string
} & React.ComponentProps<typeof Input>) {
  const t = useTranslations('myProfile')
  const id = useId()
  const code = state.fieldErrors[name]
  const message = code
    ? t.has(`errors.${code}` as never)
      ? t(`errors.${code}` as never)
      : t('errors.generic')
    : null
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{t(`fields.${name}` as never)}</Label>
      <Input
        id={id}
        name={name}
        defaultValue={defaultValue}
        aria-invalid={message ? true : undefined}
        aria-describedby={message ? `${id}-error` : hint ? `${id}-hint` : undefined}
        {...props}
      />
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {message ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {message}
        </p>
      ) : null}
    </div>
  )
}

export function MyDataTab({
  form,
  profile,
  fallbackName,
  email,
}: {
  form: FormBinding
  profile: UserProfile | null
  fallbackName: string
  email: string
}) {
  const t = useTranslations('myProfile')
  const { state } = form
  const [open, setOpen] = useState<string[]>([])
  // Seção com campo recusado aparece aberta, para o erro não ficar escondido.
  const withError = [
    ...(EMERGENCY.some((f) => f in state.fieldErrors) ? ['emergency'] : []),
    ...(ADDRESS.some((f) => f in state.fieldErrors) ? ['address'] : []),
  ]
  const field = (name: string, value: string | null | undefined, extra: object = {}) => (
    <TextField name={name} state={state} defaultValue={value ?? ''} {...extra} />
  )
  // Fechada, a seção continua no formulário: salvar não apaga o que está nela.
  const section = 'data-[state=closed]:[&_[data-slot=accordion-content]]:hidden'

  return (
    <form
      id={form.id}
      action={form.action}
      onSubmit={keepValues(form.action)}
      noValidate
      className="flex flex-col gap-4"
    >
      {formStatus(form, t)}
      <Card className="gap-4 px-5 max-tab:px-3.5">
        <p className="text-xs text-muted-foreground">{t('data.note')}</p>
        <div className="grid gap-4 tab:grid-cols-2">
          {field('fullName', profile?.full_name ?? fallbackName, {
            maxLength: 120,
            required: true,
            autoComplete: 'name',
          })}
          {field('preferredName', profile?.preferred_name, { maxLength: 60 })}
          <div className="flex min-w-0 flex-col gap-1.5 tab:col-span-2">
            <Label htmlFor={`${form.id}-email`}>{t('fields.email')}</Label>
            <Input id={`${form.id}-email`} value={email} readOnly disabled />
            <p className="text-xs text-muted-foreground">{t('data.emailHint')}</p>
          </div>
          {field('phone', profile?.phone_e164, { type: 'tel', maxLength: 30 })}
          {field('birthDate', profile?.birth_date, { type: 'date' })}
          {field('taxId', profile?.tax_id, { maxLength: 20 })}
        </div>
      </Card>
      <Accordion
        type="multiple"
        value={[...new Set([...open, ...withError])]}
        onValueChange={setOpen}
      >
        <AccordionItem value="emergency" className={section}>
          <AccordionTrigger data-testid="section-emergency">{t('data.emergency')}</AccordionTrigger>
          <AccordionContent forceMount className="grid gap-4 tab:grid-cols-2">
            {field('emergencyName', profile?.emergency_name, { maxLength: 120 })}
            {field('emergencyPhone', profile?.emergency_phone_e164, {
              type: 'tel',
              maxLength: 30,
            })}
          </AccordionContent>
        </AccordionItem>
        <AccordionItem value="address" className={section}>
          <AccordionTrigger data-testid="section-address">{t('data.address')}</AccordionTrigger>
          <AccordionContent forceMount className="grid gap-4 tab:grid-cols-2">
            {field('postalCode', profile?.postal_code, { maxLength: 12 })}
            {field('state', profile?.state, { maxLength: 60 })}
            {field('city', profile?.city, { maxLength: 80 })}
            {field('district', profile?.district, { maxLength: 80 })}
            {field('street', profile?.street, { maxLength: 120 })}
            {field('streetNumber', profile?.street_number, { maxLength: 20 })}
            {field('complement', profile?.complement, { maxLength: 80 })}
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </form>
  )
}
