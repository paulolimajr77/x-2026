'use client'
// "Editar atendimento" (doc 12 §29b): o paciente está travado; trocar o serviço ou a cobrança
// atualiza o lançamento pendente. Com a cobrança paga, serviço e cobrança não mudam. Quem não vê o
// financeiro não recebe o valor atual: deixar o campo vazio o mantém. O avulso vem da tabela e fica
// só para leitura; com "Alterar o preço do atendimento" abre o campo e a justificativa (1.32-I).
import { useTranslations } from 'next-intl'
import { startTransition, useActionState, useCallback, useId, useState } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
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
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { Choice } from '@/components/sales/new-sale-panel/shared'
import { updateAppointment } from '@/lib/agenda/edit-actions'
import { courtesyChoice } from '@/lib/agenda/charge'
import {
  editPriceDefault,
  priceOverrideStep,
  startPriceOverride,
  type PriceOverrideAction,
} from '@/lib/agenda/changed-price'
import type { AppointmentDetail } from '@/lib/agenda/detail'
import {
  DURATION_MAX,
  DURATION_MIN,
  INITIAL_APPOINTMENT_STATE,
  NOTES_MAX,
  type AppointmentState,
} from '@/lib/agenda/schema'
import { refuses } from '@/lib/agenda/slots'
import type { ScheduleOptions } from '@/lib/agenda/schedule-options'
import { pickableServices } from '@/lib/agenda/service-options'
import type { AppointmentStatus } from '@/lib/agenda/slots'
import { needsReason, type ReasonStatus } from '@/lib/agenda/status-reason'
import { clockTime } from '@/lib/agenda/view'
import { centsToInput } from '@/lib/money'
import { ChargeSection } from '../schedule-panel/charge-section'
import { RescheduleDialog } from '../reschedule-dialog'
import { WhenSection } from '../schedule-panel/when-section'
import { ownerChoices } from './dialogs'
import { usePanelError } from './shared'
import { offeredStatuses } from './actions-tab'
import { StatusReasonDialog, type ReasonChoice } from './status-reason-dialog'

const SLOT_FIELDS = ['service_id', 'professional_id', 'date', 'time', 'duration_min'] as const
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

export function EditPanel({
  detail,
  options,
  onClose,
}: {
  detail: AppointmentDetail
  options: ScheduleOptions
  onClose: () => void
}) {
  const t = useTranslations('agenda.panel.editForm')
  const tp = useTranslations('agenda.panel')
  const ts = useTranslations('agenda.status')
  const tr = useTranslations('agenda.reason')
  const tf = useTranslations('agenda.schedule')
  const clinic = useRenderedClinic()
  const errorText = usePanelError()
  const formId = useId()
  // A cópia do que se editava: o painel de baixo pode reler o atendimento, o formulário não troca.
  const [original] = useState(detail)
  const paid = original.chargeStatus === 'paid'
  const pendingCharge = original.chargeKind === 'pending'
  const originalCharge =
    original.saleId || pendingCharge
      ? 'keep'
      : original.chargeKind === 'courtesy'
        ? 'courtesy'
        : 'single'

  // 1.42-l: marcação de pacote/plano tem o serviço travado até "Tirar do pacote"; a realizada, sempre.
  const inPack = original.saleId !== null && ['package', 'plan'].includes(original.chargeKind)
  const [removed, setRemoved] = useState(false)
  const [askingRemoval, setAskingRemoval] = useState(false)
  const serviceLocked = paid || original.status === 'done' || (inPack && !removed)
  const [serviceId, setServiceId] = useState(original.service.id)
  const [picked, setPicked] = useState<string>(originalCharge)
  // O valor digitado e o "Alterar preço" valem para o serviço e o profissional em que foram
  // abertos: trocar um deles, ou "Cancelar alteração", apaga tudo e volta o preço sem alteração.
  const [override, setOverride] = useState(() =>
    startPriceOverride(`${original.service.id}|${original.professional.id}`),
  )
  const [professionalId, setProfessionalId] = useState(original.professional.id)
  const [date, setDate] = useState(original.date)
  const [time, setTime] = useState(original.time)
  const [duration, setDuration] = useState(String(original.durationMin))
  const [roomId, setRoomId] = useState(original.room?.id ?? '')
  const [status, setStatus] = useState(original.status)
  // Trocar para Falta ou Desmarcado abre a janela do motivo; "Cancelar" mantém a situação.
  const [asking, setAsking] = useState<ReasonStatus | null>(null)
  const [reason, setReason] = useState<ReasonChoice | null>(null)
  const chooseStatus = (next: AppointmentStatus) => {
    if (next !== original.status && needsReason(next)) setAsking(next)
    else {
      setStatus(next)
      setReason(null)
    }
  }
  const [notes, setNotes] = useState(original.notes ?? '')
  const [owner, setOwner] = useState(original.salesOwner?.id ?? '')
  const [section, setSection] = useState('')
  // O envio que parou em "Quem pediu?" (1.34): volta igual, com a resposta.
  const [asked, setAsked] = useState<FormData | null>(null)

  const sameService = serviceId === original.service.id
  const service = options.services.find((s) => s.id === serviceId) ?? null
  // Avulsa: o vendido avulso, o que o paciente tem em pacote/plano com saldo e o serviço atual.
  const serviceChoices =
    original.chargeKind === 'single' || removed
      ? pickableServices(
          options.services,
          new Set([original.service.id, ...original.heldServiceIds]),
        )
      : options.services
  // "Continuar no pacote" só vale para o serviço em que a venda foi feita.
  const charge = picked === 'keep' && !sameService ? '' : picked
  // Mesmo avulso (serviço e profissional): o servidor mantém o preço gravado; senão, o de tabela.
  const { keeps: keepsPrice, cents: defaultCents } = editPriceDefault({
    sameService,
    sameProfessional: professionalId === original.professional.id,
    chargeKind: original.chargeKind,
    ownPriceCents: original.ownPriceCents,
    servicePriceCents: service?.singlePriceCents ?? null,
  })
  const defaultPrice = defaultCents !== null ? centsToInput(defaultCents) : ''
  const priceKey = `${serviceId}|${professionalId}`
  const priceState = priceOverrideStep(override, { type: 'key', key: priceKey })
  if (priceState !== override) setOverride(priceState)
  const stepPrice = (action: PriceOverrideAction) =>
    setOverride((s) =>
      priceOverrideStep(priceOverrideStep(s, { type: 'key', key: priceKey }), action),
    )
  const price = priceState.text ?? defaultPrice
  const overriding = priceState.open

  const minutes = Number(duration)
  const endsAt =
    TIME.test(time) &&
    Number.isInteger(minutes) &&
    minutes >= DURATION_MIN &&
    minutes <= DURATION_MAX
      ? clockTime(Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) + minutes)
      : null

  const [state, dispatch, pending] = useActionState<AppointmentState & { slot: string }, FormData>(
    async (previous, form) => {
      const slot = SLOT_FIELDS.map((name) => String(form.get(name) ?? '')).join('|')
      let result: AppointmentState
      try {
        result = await updateAppointment(clinic, original.id, previous, form)
      } catch {
        result = { ...INITIAL_APPOINTMENT_STATE, error: 'generic' }
      }
      if (result.ok) onClose()
      setAsked(result.error === 'lateRescheduleNeedsChoice' ? form : null)
      return { ...result, slot }
    },
    { ...INITIAL_APPOINTMENT_STATE, slot: '' },
  )
  const slot = [serviceId, professionalId, date, time, duration].join('|')
  const issues = state.slot === slot ? state.issues : []
  // O que se recusa não se força.
  const canForce = issues.length > 0 && !refuses(issues)
  const fieldError = (name: string) => errorText(state.fieldErrors[name]) ?? undefined
  const reveal = useCallback((el: HTMLDivElement | null) => {
    el?.scrollIntoView({ block: 'nearest' })
  }, [])

  return (
    <SidePanel
      open
      onClose={onClose}
      title={t('title')}
      subtitle={original.patient.name}
      actionLabel={t(canForce ? 'saveAnyway' : 'save')}
      actionFormId={formId}
      actionDisabled={pending}
    >
      <form
        id={formId}
        noValidate
        action={dispatch}
        onSubmit={keepValues(dispatch)}
        className="flex flex-col gap-5"
      >
        <input type="hidden" name="updated_at" value={original.updatedAt} />
        <input type="hidden" name="charge" value={charge} />
        <input type="hidden" name="status" value={status} />
        <input type="hidden" name="status_reason_id" value={reason?.reasonId ?? ''} />
        <input type="hidden" name="status_note" value={reason?.note ?? ''} />
        <input type="hidden" name="requested_by" value={reason?.requestedBy ?? ''} />
        <input type="hidden" name="waiver_note" value={reason?.waiverNote ?? ''} />
        <input type="hidden" name="notes" value={notes} />
        <input type="hidden" name="sales_owner_id" value={owner} />
        <input type="hidden" name="confirm_issues" value={canForce ? '1' : ''} />

        {state.error && state.error !== 'lateRescheduleNeedsChoice' ? (
          <Alert variant="danger">{errorText(state.error)}</Alert>
        ) : null}

        <p className="text-sm">
          <span className="font-bold text-ink">{tf('patient')}: </span>
          {original.patient.name}
        </p>

        <Field>
          <FieldLabel htmlFor={`${formId}-service`}>{tf('service')}</FieldLabel>
          {serviceLocked ? <input type="hidden" name="service_id" value={serviceId} /> : null}
          <NativeSelect
            id={`${formId}-service`}
            name={serviceLocked ? undefined : 'service_id'}
            value={serviceId}
            disabled={serviceLocked}
            data-testid={serviceLocked ? 'service-locked' : undefined}
            onChange={(e) => setServiceId(e.target.value)}
          >
            {serviceChoices.map((s) => (
              <NativeSelectOption key={s.id} value={s.id}>
                {s.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {inPack && !removed && !paid && original.status !== 'done' ? (
            <Button
              type="button"
              variant="outline"
              className="self-start max-desk:min-h-11"
              data-testid="remove-from-package"
              onClick={() => setAskingRemoval(true)}
            >
              {tp('removeFromPackage')}
            </Button>
          ) : null}
        </Field>

        {paid ? (
          <Alert variant="warn">{t('paidLocked')}</Alert>
        ) : (
          <ChargeSection
            ready
            loading={false}
            failed={null}
            sales={[]}
            suggested={null}
            value={charge}
            onChange={setPicked}
            serviceName={service?.name ?? ''}
            price={price}
            onPrice={(text) => stepPrice({ type: 'price', text })}
            servicePriceCents={service?.singlePriceCents ?? null}
            format={original.money}
            error={fieldError('charge') ?? null}
            priceError={fieldError('price') ?? null}
            priceOverride={{
              allowed: options.canOverridePrice,
              seeMoney: original.seeMoney,
              open: overriding,
              onOpen: () => stepPrice({ type: 'open' }),
              onCancel: () => stepPrice({ type: 'cancel' }),
              note: priceState.note,
              onNote: (note) => stepPrice({ type: 'note', note }),
              noteError: fieldError('price_note') ?? null,
            }}
            keep={
              (original.saleId || pendingCharge) && sameService && !removed
                ? pendingCharge
                  ? { title: tf('charge.pending'), hint: tf('charge.pendingHint') }
                  : { title: t('keep'), hint: t('keepHint') }
                : undefined
            }
            // Avulso antigo de serviço só de pacote continua visível para não ficar sem escolha.
            packageOnly={
              (service?.packageOnly ?? false) && !(sameService && original.chargeKind === 'single')
            }
            allowPending={(service?.packageOnly ?? false) && !(pendingCharge && sameService)}
            showNoPackage={false}
            courtesy={courtesyChoice({
              canCourtesy: options.canCourtesy,
              recorded: original.chargeKind === 'courtesy',
            })}
            priceHint={
              [
                // Sem ver valores o gravado não aparece: fechado ele fica; aberto, vazio o mantém.
                keepsPrice && !original.seeMoney ? t(overriding ? 'priceKeep' : 'priceKept') : null,
                original.chargeStatus === 'pending' ? t('willUpdate') : null,
              ]
                .filter(Boolean)
                .join(' ') || undefined
            }
          />
        )}

        <Field>
          <FieldLabel htmlFor={`${formId}-owner`}>{tp('owner')}</FieldLabel>
          <NativeSelect
            id={`${formId}-owner`}
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
          >
            <NativeSelectOption value="">{tp('noOwner')}</NativeSelectOption>
            {ownerChoices(original).map((m) => (
              <NativeSelectOption key={m.id} value={m.id}>
                {m.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <FieldDescription>{tp('ownerHint')}</FieldDescription>
        </Field>

        <WhenSection
          professionals={
            // Só quem faz o serviço (1.10d); quem já atende continua na lista.
            service?.professionalIds
              ? options.professionals.filter(
                  (p) =>
                    service.professionalIds!.includes(p.id) || p.id === original.professional.id,
                )
              : options.professionals
          }
          professionalId={professionalId}
          onProfessional={setProfessionalId}
          date={date}
          onDate={setDate}
          time={time}
          onTime={setTime}
          duration={duration}
          onDuration={setDuration}
          endsAt={endsAt}
          rooms={options.rooms}
          roomId={roomId}
          onRoom={setRoomId}
          // A contagem incluiria o próprio atendimento: a lotação é conferida ao salvar.
          occupancy={null}
          errors={{
            professional: fieldError('professional'),
            date: fieldError('date'),
            time: fieldError('time'),
            duration: fieldError('duration'),
          }}
        />

        <Accordion type="single" collapsible value={section} onValueChange={setSection}>
          <AccordionItem value="more">
            <AccordionTrigger>{tf('more')}</AccordionTrigger>
            <AccordionContent className="flex flex-col gap-4">
              {original.can.status === 'free' ? (
                <Choice
                  label={t('status')}
                  value={status}
                  onChange={chooseStatus}
                  options={offeredStatuses(original.status).map((value) => ({
                    value,
                    label: ts(value),
                  }))}
                  hint={reason ? `${tr('label')}: ${reason.label}` : undefined}
                />
              ) : null}
              {reason && needsReason(status) ? (
                <Button
                  type="button"
                  variant="link"
                  className="self-start max-desk:min-h-11"
                  onClick={() => setAsking(status)}
                >
                  {tr('change')}
                </Button>
              ) : null}
              {fieldError('reason') ? <FieldError>{fieldError('reason')}</FieldError> : null}
              <Field>
                <FieldLabel htmlFor={`${formId}-notes`}>{tf('notes')}</FieldLabel>
                <Textarea
                  id={`${formId}-notes`}
                  value={notes}
                  maxLength={NOTES_MAX}
                  onChange={(e) => setNotes(e.target.value)}
                />
                {state.fieldErrors.notes ? <FieldError>{fieldError('notes')}</FieldError> : null}
              </Field>
            </AccordionContent>
          </AccordionItem>
        </Accordion>

        {issues.length > 0 ? (
          <Alert variant="warn" data-testid="schedule-issues" ref={reveal}>
            <p className="font-bold">{t('issuesTitle')}</p>
            <ul className="list-disc pl-5">
              {issues.map((issue) => (
                <li key={issue}>
                  {tf(`issues.${issue}`, {
                    name: options.professionals.find((p) => p.id === professionalId)?.name ?? '',
                  })}
                </li>
              ))}
            </ul>
          </Alert>
        ) : null}
      </form>
      {asking ? (
        <StatusReasonDialog
          status={asking}
          patient={original.patient.name}
          date={date}
          time={time}
          cancel={original}
          onClose={() => setAsking(null)}
          onConfirm={(choice) => {
            setStatus(asking)
            setReason(choice)
            setAsking(null)
          }}
        />
      ) : null}
      {askingRemoval ? (
        <ConfirmDialog
          title={tp('removeFromPackage')}
          description={tp('removeFromPackageConfirm', { name: original.service.name })}
          confirmLabel={tp('removeFromPackageAction')}
          onConfirm={() => {
            setRemoved(true)
            setPicked('')
            setAskingRemoval(false)
          }}
          onClose={() => setAskingRemoval(false)}
        />
      ) : null}
      {asked ? (
        <RescheduleDialog
          appointmentId={original.id}
          to={{ date: String(asked.get('date')), time: String(asked.get('time')) }}
          pending={pending}
          onClose={() => setAsked(null)}
          onConfirm={(choice) => {
            asked.set('requested_by', choice.requestedBy)
            asked.set('waiver_note', choice.waiverNote ?? '')
            asked.set('reschedule_reason_id', choice.reasonId ?? '')
            setAsked(null)
            startTransition(() => dispatch(asked))
          }}
        />
      ) : null}
    </SidePanel>
  )
}
