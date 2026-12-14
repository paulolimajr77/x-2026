'use client'
// "Novo paciente" (doc 12 §16b e §60): 4 campos do cadastro rápido e o "Cadastro completo"
// recolhido com os demais blocos. Os campos recolhidos continuam no formulário. Os painéis das
// listas e o aviso de telefone repetido ficam FORA do <form> (cada um tem o seu envio).
import { SlidersHorizontal } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { startTransition, useActionState, useId, useRef, useState } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Toggle } from '@/components/ui/toggle'
import type { CountryCode } from '@/lib/country'
import { createPatient, getResponsibleBilling, updatePatient } from '@/lib/patients/actions'
import {
  COMPLAINT_MAX,
  GENDERS,
  INITIAL_PATIENT_STATE,
  NAME_MAX,
  PREFERRED_NAME_MAX,
  RELATIONSHIPS,
  isMinor,
  type BillingKind,
  type Insurance,
  type LeadChannel,
  type PatientFormState,
  type PatientLabel,
} from '@/lib/patients/schema'
import { DuplicateDialog, type DuplicateDecision } from './duplicate-dialog'
import { InsurancesPanel } from './insurances-panel'
import { OriginChannelsPanel } from './origin-channels-panel'
import { PatientPicker } from './patient-picker'

const QUICK_FIELDS = ['full_name', 'preferred_name', 'phone', 'chief_complaint']

type ControlProps = {
  id: string
  name: string
  'aria-invalid'?: true
  'aria-describedby'?: string
}

function Block({
  title,
  hint,
  children,
}: {
  title: string
  hint?: string
  children: React.ReactNode
}) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-4 border-t pt-4">
      <div>
        <h3 className="text-sm font-bold text-ink">{title}</h3>
        {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </section>
  )
}

/** Dados para editar. O documento (do paciente e da faturação) nunca vem: vazio mantém o atual. */
export type PatientEdit = {
  id: string
  updatedAt: string
  values: Record<string, string>
  usesSocialName: boolean
  /** Responsável legal já autorizou: o banco não aceita autorizar de novo. */
  guardianConsented: boolean
  responsible: PatientLabel | null
  referredBy: PatientLabel | null
}

export function PatientForm({
  country,
  today,
  channels,
  insurances,
  canManageLists,
  onClose,
  onCreated,
  edit,
  initialValues,
}: {
  country: CountryCode
  today: string
  channels: LeadChannel[]
  insurances: Insurance[]
  canManageLists: boolean
  onClose: () => void
  /** Chamado com o nome e o id, quando o cadastro foi gravado (antes de fechar). */
  onCreated?: (fullName: string, id?: string) => void
  edit?: PatientEdit
  /** Cadastro novo já preenchido (ex.: telefone da conversa). */
  initialValues?: Record<string, string>
}) {
  const initial = edit?.values ?? initialValues ?? {}
  const t = useTranslations('patients')
  const clinic = useRenderedClinic()
  const formId = useId()
  const formRef = useRef<HTMLFormElement>(null)
  const [full, setFull] = useState(!!edit)
  const [birth, setBirth] = useState(initial.birth_date ?? '')
  // Datas digitadas pela metade: o navegador as entrega vazias, e vazio seria aceito.
  const [incomplete, setIncomplete] = useState<string[]>([])
  const [billing, setBilling] = useState<BillingKind>(
    initial.billing_kind === 'company' ? 'company' : 'person',
  )
  const [channelId, setChannelId] = useState(initial.origin_channel_id ?? '')
  const [insuranceId, setInsuranceId] = useState(initial.insurance_id ?? '')
  const [referredBy, setReferredBy] = useState<PatientLabel | null>(edit?.referredBy ?? null)
  const [responsible, setResponsible] = useState<PatientLabel | null>(edit?.responsible ?? null)
  // Atalho "usar os dados do responsável" na faturação: espera e erro só deste botão.
  const [billingPending, setBillingPending] = useState(false)
  const [billingError, setBillingError] = useState<string | null>(null)
  const [panel, setPanel] = useState<'channels' | 'insurances' | null>(null)
  // A resposta com repetidos que a pessoa já fechou (ou já respondeu).
  const [dismissed, setDismissed] = useState<PatientFormState | null>(null)

  const [state, formAction, pending] = useActionState<PatientFormState, FormData>(
    async (prev, form) => {
      const result = edit
        ? await updatePatient(clinic, edit.id, prev, form)
        : await createPatient(clinic, prev, form)
      if (result.ok) {
        onCreated?.(String(form.get('full_name') ?? '').trim(), result.createdId)
        onClose()
      }
      // Erro num campo recolhido: abre o cadastro completo para a pessoa ver.
      else if (Object.keys(result.fieldErrors).some((f) => !QUICK_FIELDS.includes(f))) setFull(true)
      return result
    },
    INITIAL_PATIENT_STATE,
  )

  const send = keepValues(formAction)
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    const bad = [...event.currentTarget.querySelectorAll<HTMLInputElement>('input[type="date"]')]
      .filter((el) => !el.matches(':disabled') && el.validity.badInput)
      .map((el) => el.name)
    setIncomplete(bad)
    if (bad.length === 0) return send(event)
    event.preventDefault()
    setFull(true)
  }
  // Voltou a ter um valor inteiro (ou foi apagada): o aviso sai.
  const checkDate = (el: HTMLInputElement) => {
    if (!el.validity.badInput) setIncomplete((list) => list.filter((name) => name !== el.name))
  }

  const decide = (decision: DuplicateDecision) => {
    if (!formRef.current) return
    const data = new FormData(formRef.current)
    for (const [name, value] of Object.entries(decision)) data.set(name, value)
    setDismissed(state)
    startTransition(() => formAction(data))
  }

  const message = (code: string) =>
    t.has(`errors.${code}` as never) ? t(`errors.${code}` as never) : t('errors.generic')

  // Preenche a faturação com os dados de quem paga (o responsável), sobrescrevendo o que havia.
  // É só um atalho: a pessoa revê e edita antes de gravar.
  const fillBillingFromResponsible = async () => {
    if (!responsible) return
    setBillingPending(true)
    setBillingError(null)
    try {
      const result = await getResponsibleBilling(clinic, responsible.id)
      if (!result.ok) {
        setBillingError(result.error)
        return
      }
      setBilling('person')
      const elements = formRef.current?.elements
      for (const [name, value] of Object.entries(result.data)) {
        const el = elements?.namedItem(name)
        if (el instanceof HTMLInputElement) {
          el.value = value
          // Data trocada pelo atalho: some o aviso de "data pela metade" que havia.
          checkDate(el)
        }
      }
    } catch {
      // A ação nem chegou ao servidor (rede).
      setBillingError('generic')
    } finally {
      setBillingPending(false)
    }
  }

  const field = (
    name: string,
    label: string,
    control: (props: ControlProps) => React.ReactNode,
    hint?: string,
  ) => {
    const id = `${formId}-${name}`
    const error = incomplete.includes(name) ? 'incompleteDate' : state.fieldErrors[name]
    return (
      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {control({
          id,
          name,
          'aria-invalid': error ? true : undefined,
          'aria-describedby': error ? `${id}-error` : undefined,
        })}
        {hint ? <FieldDescription>{hint}</FieldDescription> : null}
        {error ? <FieldError id={`${id}-error`}>{message(error)}</FieldError> : null}
      </Field>
    )
  }
  const input = (
    name: string,
    label: string,
    props: React.ComponentProps<typeof Input> = {},
    hint?: string,
  ) =>
    field(
      name,
      label,
      (control) => <Input maxLength={120} defaultValue={initial[name]} {...props} {...control} />,
      hint,
    )

  const relationshipOptions = (
    <>
      <NativeSelectOption value="">{t('form.select')}</NativeSelectOption>
      {RELATIONSHIPS.map((key) => (
        <NativeSelectOption key={key} value={key}>
          {t(`relationships.${key}`)}
        </NativeSelectOption>
      ))}
    </>
  )
  const company = billing === 'company'
  const billingDocument = country === 'PT' ? 'billingNif' : company ? 'billingCnpj' : 'billingCpf'
  const isReferral = channels.find((c) => c.id === channelId)?.default_key === 'referral'
  const manageButton = (target: 'channels' | 'insurances', label: string) =>
    canManageLists ? (
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={label}
        title={label}
        onClick={() => setPanel(target)}
      >
        <SlidersHorizontal aria-hidden="true" />
      </Button>
    ) : null

  return (
    <SidePanel
      open
      onClose={onClose}
      title={edit ? t('record.editTitle') : t('form.title')}
      actionLabel={pending ? t('form.saving') : edit ? t('record.save') : t('form.submit')}
      actionFormId={formId}
      actionDisabled={pending}
    >
      <form
        id={formId}
        ref={formRef}
        action={formAction}
        onSubmit={submit}
        noValidate
        className="flex flex-col gap-4"
        data-testid="patient-form"
      >
        {edit ? (
          <>
            <input type="hidden" name="updated_at" value={edit.updatedAt} />
            <input
              type="hidden"
              name="prev_billing_kind"
              value={initial.billing_kind ?? 'person'}
            />
            <input type="hidden" name="prev_billing_name" value={initial.billing_name ?? ''} />
          </>
        ) : null}
        {incomplete.length > 0 ? (
          <Alert variant="danger">{message('review')}</Alert>
        ) : state.error ? (
          <Alert variant="danger">{message(state.error)}</Alert>
        ) : null}
        {input('full_name', t('form.fields.fullName'), { maxLength: NAME_MAX, required: true })}
        {input('preferred_name', t('form.fields.preferredName'), { maxLength: PREFERRED_NAME_MAX })}
        {input(
          'phone',
          t('form.fields.phone'),
          { type: 'tel', inputMode: 'tel', maxLength: 30, required: true },
          t('form.hints.phone'),
        )}
        {field(
          'chief_complaint',
          t('form.fields.complaint'),
          (control) => (
            <Textarea
              {...control}
              defaultValue={initial.chief_complaint}
              rows={2}
              maxLength={COMPLAINT_MAX}
              placeholder={t('form.fields.complaintPlaceholder')}
            />
          ),
          t('form.hints.complaint'),
        )}

        <Accordion
          type="single"
          collapsible
          value={full ? 'full' : ''}
          onValueChange={(v) => setFull(v === 'full')}
        >
          <AccordionItem value="full" className="overflow-visible">
            <AccordionTrigger>{t('form.full')}</AccordionTrigger>
            {/* forceMount: recolhido, o que foi digitado continua no envio. */}
            <AccordionContent forceMount hidden={!full} className="gap-5">
              <Block title={t('form.sections.personal')}>
                <Label className="flex min-h-11 items-center gap-3">
                  <Switch name="uses_social_name" defaultChecked={edit?.usesSocialName} />
                  {t('form.fields.socialName')}
                </Label>
                {input(
                  'tax_id',
                  t(country === 'PT' ? 'form.fields.taxIdNif' : 'form.fields.taxIdCpf'),
                  { maxLength: 20 },
                  edit ? t('record.keepDocument') : undefined,
                )}
                {input('birth_date', t('form.fields.birthDate'), {
                  type: 'date',
                  min: '1900-01-01',
                  max: today,
                  onChange: (e) => {
                    setBirth(e.target.value)
                    checkDate(e.target)
                  },
                  onKeyUp: (e) => checkDate(e.currentTarget),
                })}
                {isMinor(birth, today) && !edit?.guardianConsented ? (
                  <Label className="flex min-h-11 items-center gap-3">
                    <Checkbox name="guardian_consent" />
                    {t('form.fields.guardianConsent')}
                  </Label>
                ) : null}
                {field('gender', t('form.fields.gender'), (control) => (
                  <NativeSelect {...control} defaultValue={initial.gender ?? 'undisclosed'}>
                    {GENDERS.map((key) => (
                      <NativeSelectOption key={key} value={key}>
                        {t(`form.genders.${key}`)}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                ))}
                {input('occupation', t('form.fields.occupation'), { maxLength: 80 })}
              </Block>

              <Block title={t('form.sections.contact')}>
                {input('email', t('form.fields.email'), { type: 'email', maxLength: 254 })}
              </Block>

              <Block title={t('form.sections.address')}>
                {input('postal_code', t('form.fields.postalCode'), { maxLength: 12 })}
                {input('state', t('form.fields.state'), { maxLength: 60 })}
                {input('city', t('form.fields.city'), { maxLength: 80 })}
                {input('district', t('form.fields.district'), { maxLength: 80 })}
                {input('street', t('form.fields.street'))}
                {input('street_number', t('form.fields.streetNumber'), { maxLength: 20 })}
                {input('complement', t('form.fields.complement'), { maxLength: 80 })}
              </Block>

              <Block title={t('form.sections.billing')}>
                <input type="hidden" name="billing_kind" value={billing} />
                <div
                  role="group"
                  aria-label={t('form.fields.billingKind')}
                  className="flex flex-wrap gap-2"
                >
                  {(['person', 'company'] as const).map((kind) => (
                    <Toggle
                      key={kind}
                      variant="choice"
                      pressed={billing === kind}
                      onPressedChange={() => setBilling(kind)}
                    >
                      {t(
                        kind === 'person'
                          ? 'form.fields.billingPerson'
                          : 'form.fields.billingCompany',
                      )}
                    </Toggle>
                  ))}
                </div>
                {responsible ? (
                  <div className="flex flex-col gap-1">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={billingPending}
                      onClick={fillBillingFromResponsible}
                    >
                      {t('form.useResponsibleBilling')}
                    </Button>
                    {billingError ? <FieldError>{message(billingError)}</FieldError> : null}
                  </div>
                ) : null}
                {input(
                  'billing_name',
                  t(company ? 'form.fields.billingCompanyName' : 'form.fields.billingName'),
                )}
                {input('billing_tax_id', t(`form.fields.${billingDocument}`), { maxLength: 20 })}
                {/* Pessoa jurídica: escondidos e desligados (não vão no envio), mas sem perder
                    o que já foi digitado. */}
                <fieldset disabled={company} hidden={company} className="min-w-0">
                  <div className="flex flex-col gap-4">
                    {input('billing_birth_date', t('form.fields.billingBirthDate'), {
                      type: 'date',
                      min: '1900-01-01',
                      max: today,
                      onChange: (e) => checkDate(e.target),
                      onKeyUp: (e) => checkDate(e.currentTarget),
                    })}
                    {input('billing_phone', t('form.fields.billingPhone'), {
                      type: 'tel',
                      maxLength: 30,
                    })}
                  </div>
                </fieldset>
                {input(
                  'billing_email',
                  t(company ? 'form.fields.billingCompanyEmail' : 'form.fields.billingEmail'),
                  { type: 'email', maxLength: 254 },
                )}
              </Block>

              <Block title={t('form.sections.emergency')} hint={t('form.hints.emergency')}>
                {input('emergency_name', t('form.fields.emergencyName'))}
                {input('emergency_phone', t('form.fields.emergencyPhone'), {
                  type: 'tel',
                  maxLength: 30,
                })}
              </Block>

              <Block title={t('form.sections.origin')} hint={t('form.hints.origin')}>
                {field('origin_channel_id', t('form.fields.origin'), (control) => (
                  <div className="flex min-w-0 items-center gap-2">
                    <NativeSelect
                      {...control}
                      value={channelId}
                      onChange={(e) => setChannelId(e.target.value)}
                    >
                      <NativeSelectOption value="">{t('form.select')}</NativeSelectOption>
                      {channels
                        .filter((c) => !c.archived_at || c.id === initial.origin_channel_id)
                        .map((c) => (
                          <NativeSelectOption key={c.id} value={c.id}>
                            {c.default_key ? t(`channels.keys.${c.default_key}`) : c.name}
                          </NativeSelectOption>
                        ))}
                    </NativeSelect>
                    {manageButton('channels', t('form.manageChannels'))}
                  </div>
                ))}
                {isReferral ? (
                  <PatientPicker
                    name="referred_by_patient_id"
                    label={t('form.fields.referredBy')}
                    selected={referredBy}
                    onSelect={setReferredBy}
                  />
                ) : null}
              </Block>

              <Block title={t('form.sections.insurance')} hint={t('form.hints.insurance')}>
                {field('insurance_id', t('form.fields.insurance'), (control) => (
                  <div className="flex min-w-0 items-center gap-2">
                    <NativeSelect
                      {...control}
                      value={insuranceId}
                      onChange={(e) => setInsuranceId(e.target.value)}
                    >
                      <NativeSelectOption value="">{t('form.select')}</NativeSelectOption>
                      {insurances
                        .filter((i) => i.active || i.id === initial.insurance_id)
                        .map((i) => (
                          <NativeSelectOption key={i.id} value={i.id}>
                            {i.name}
                          </NativeSelectOption>
                        ))}
                    </NativeSelect>
                    {manageButton('insurances', t('form.manageInsurances'))}
                  </div>
                ))}
                {input(
                  'insurance_number',
                  t('form.fields.insuranceNumber'),
                  {
                    maxLength: 40,
                    autoComplete: 'off',
                    // Sem seguro não há número: o campo fica desligado (e não é enviado).
                    disabled: insuranceId === '',
                  },
                  t('form.hints.insuranceNumber'),
                )}
              </Block>

              <Block title={t('form.sections.responsible')} hint={t('form.hints.responsible')}>
                <PatientPicker
                  name="responsible_patient_id"
                  onlyHolders
                  allowCreate
                  label={t('form.fields.responsible')}
                  selected={responsible}
                  onSelect={(patient) => {
                    setResponsible(patient)
                    // Erro do atalho da faturação era do responsável anterior.
                    setBillingError(null)
                  }}
                />
                {responsible
                  ? field('responsible_relationship', t('form.fields.relationship'), (control) => (
                      <NativeSelect
                        {...control}
                        defaultValue={initial.responsible_relationship ?? ''}
                      >
                        {relationshipOptions}
                      </NativeSelect>
                    ))
                  : null}
              </Block>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </form>

      {panel === 'channels' ? (
        <OriginChannelsPanel channels={channels} onClose={() => setPanel(null)} />
      ) : null}
      {panel === 'insurances' ? (
        <InsurancesPanel insurances={insurances} onClose={() => setPanel(null)} />
      ) : null}
      {state.duplicates && state !== dismissed ? (
        <DuplicateDialog
          duplicates={state.duplicates}
          responsibles={state.responsibles ?? []}
          pending={pending}
          onDecide={decide}
          onCancel={() => setDismissed(state)}
        />
      ) : null}
    </SidePanel>
  )
}
