'use client'
// Agendar atendimento (doc 12 §15b e §46) com a cobrança decidida no ato. O painel nasce com um
// pedido novo (client_request_id): enviar duas vezes não cria dois atendimentos. Avisos do horário
// (feriado, fora do expediente, profissional ocupado) pedem "Agendar mesmo assim"; a lotação da
// sala e o saldo do pacote são travas do banco. Tudo é conferido de novo no servidor.
import { useTranslations } from 'next-intl'
import { useActionState, useCallback, useEffect, useId, useState } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { SidePanel } from '@/components/layout/SidePanel'
import {
  StatusReasonDialog,
  type ReasonChoice,
} from '@/components/agenda/appointment-panel/status-reason-dialog'
import { PatientForm } from '@/components/patients/patient-form'
import { PatientPicker } from '@/components/patients/patient-picker'
import { NewSalePanel } from '@/components/sales/new-sale-panel'
import { Choice } from '@/components/sales/new-sale-panel/shared'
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
import {
  createAppointment,
  getChargeOptions,
  getRoomOccupancy,
  type ChargeChoice,
  type RoomUse,
} from '@/lib/agenda/actions'
import { courtesyChoice, suggestedCharge } from '@/lib/agenda/charge'
import {
  priceOverrideStep,
  startPriceOverride,
  type PriceOverrideAction,
} from '@/lib/agenda/changed-price'
import {
  APPOINTMENT_STATUSES,
  DURATION_MAX,
  DURATION_MIN,
  INITIAL_APPOINTMENT_STATE,
  NOTES_MAX,
  type AppointmentState,
} from '@/lib/agenda/schema'
import type { ScheduleOptions } from '@/lib/agenda/schedule-options'
import { needsReason, type ReasonStatus } from '@/lib/agenda/status-reason'
import { clockTime } from '@/lib/agenda/view'
import { centsToInput } from '@/lib/money'
import type { PatientLabel } from '@/lib/patients/schema'
import { getSaleOptionsForAppointment } from '@/lib/sales/actions'
import type { SaleOptions } from '@/lib/sales/read'
import { ChargeSection, saleValue } from './charge-section'
import { WhenSection } from './when-section'

/** O que já se sabe ao abrir: pelo horário clicado ou pela lista de pacientes. */
export type SchedulePrefill = {
  patient?: PatientLabel
  professionalId?: string
  date?: string
  /** 'HH:MM'. */
  time?: string
  roomId?: string
  /** "Agendar" do painel da venda (1.29): o serviço e a venda já escolhidos. */
  serviceId?: string
  saleId?: string
}

/** Os campos de que dependem os avisos do horário: mudou um, a confirmação anterior não vale. */
const SLOT_FIELDS = ['service_id', 'professional_id', 'date', 'time', 'duration_min'] as const

type PanelState = AppointmentState & { slot: string }

const DAY = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

export function SchedulePanel({
  options,
  prefill = {},
  onClose,
  onCreated,
}: {
  options: ScheduleOptions
  prefill?: SchedulePrefill
  onClose: () => void
  onCreated: () => void
}) {
  const t = useTranslations('agenda.schedule')
  const ts = useTranslations('agenda.status')
  const tr = useTranslations('agenda.reason')
  const clinic = useRenderedClinic()
  const formId = useId()
  const { services, professionals, rooms, money: format } = options

  // Um pedido por painel aberto: o banco não grava o mesmo pedido duas vezes.
  const [requestId] = useState(() => crypto.randomUUID())
  const [patient, setPatient] = useState<PatientLabel | null>(prefill.patient ?? null)
  const [creatingPatient, setCreatingPatient] = useState(false)
  const [createdName, setCreatedName] = useState<string | null>(null)
  const [serviceId, setServiceId] = useState(() =>
    services.some((s) => s.id === prefill.serviceId) ? prefill.serviceId! : '',
  )
  const [professionalId, setProfessionalId] = useState(() => {
    const wanted = professionals.find((p) => p.id === prefill.professionalId)
    return wanted?.id ?? (professionals.length === 1 ? professionals[0].id : '')
  })
  const [date, setDate] = useState(prefill.date ?? options.today)
  const [time, setTime] = useState(prefill.time ?? '')
  const [duration, setDuration] = useState('')
  const [roomId, setRoomId] = useState(prefill.roomId ?? '')
  const [status, setStatus] = useState<(typeof APPOINTMENT_STATUSES)[number]>('scheduled')
  // Falta ou Desmarcado abre a janela do motivo; "Cancelar" mantém a situação anterior.
  const [asking, setAsking] = useState<ReasonStatus | null>(null)
  const [reason, setReason] = useState<ReasonChoice | null>(null)
  const chooseStatus = (next: (typeof APPOINTMENT_STATUSES)[number]) => {
    if (needsReason(next)) setAsking(next)
    else {
      setStatus(next)
      setReason(null)
    }
  }
  const [notes, setNotes] = useState('')
  const [section, setSection] = useState('')
  // A cobrança escolhida à mão vale para o paciente e o serviço em que foi escolhida.
  const [picked, setPicked] = useState<{ key: string; value: string } | null>(() =>
    prefill.saleId && prefill.patient && prefill.serviceId
      ? { key: `${prefill.patient.id}|${prefill.serviceId}`, value: saleValue(prefill.saleId) }
      : null,
  )
  // 1.32-I: o preço vem da tabela; "Alterar preço" (com a permissão) abre o campo e o motivo.
  // Trocar serviço ou profissional, ou "Cancelar alteração", apaga o valor e a justificativa.
  const [override, setOverride] = useState(() => startPriceOverride(''))
  const [loaded, setLoaded] = useState<{
    key: string
    sales: ChargeChoice[]
    error: string | null
  } | null>(null)
  const [occupied, setOccupied] = useState<{ key: string; rooms: RoomUse[] } | null>(null)
  // "Vender pacote" (1.10c): a Nova venda abre por cima; ao registrar, as cobranças são relidas.
  const [selling, setSelling] = useState<SaleOptions | null>(null)
  const [openingSale, setOpeningSale] = useState(false)
  const [sellError, setSellError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  const service = services.find((s) => s.id === serviceId) ?? null
  // Só quem faz o serviço (1.10d; sem lista, todos).
  const serviceProfessionals = service?.professionalIds
    ? professionals.filter((p) => service.professionalIds!.includes(p.id))
    : professionals
  const minutes = Number(duration)
  const validDuration =
    Number.isInteger(minutes) && minutes >= DURATION_MIN && minutes <= DURATION_MAX
  const endsAt =
    TIME.test(time) && validDuration
      ? clockTime(Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) + minutes)
      : null

  // ---- Cobrança ------------------------------------------------------------------------------
  const patientId = patient?.id ?? ''
  const pickKey = `${patientId}|${serviceId}`
  const chargeKey = patientId && serviceId && DAY.test(date) ? `${pickKey}|${date}|${reload}` : null

  useEffect(() => {
    if (!chargeKey) return
    const [forPatient, forService, day] = chargeKey.split('|')
    let stale = false
    const load = async () => {
      let next: { sales: ChargeChoice[]; error: string | null }
      try {
        const result = await getChargeOptions(clinic, {
          patientId: forPatient,
          serviceId: forService,
          date: day,
        })
        next = { sales: result.options, error: result.error }
      } catch {
        next = { sales: [], error: 'generic' }
      }
      if (!stale) setLoaded({ key: chargeKey, ...next })
    }
    void load()
    return () => {
      stale = true
    }
  }, [chargeKey, clinic])

  const charges = chargeKey && loaded?.key === chargeKey ? loaded : null
  const loadingCharges = chargeKey !== null && charges === null
  const sales = charges?.sales ?? []
  const suggested = suggestedCharge(sales)?.saleId ?? null
  const handPicked = picked?.key === pickKey ? picked.value : null
  const keep =
    (handPicked === 'single' && !service?.packageOnly) ||
    (handPicked === 'courtesy' && options.canCourtesy) ||
    (handPicked === 'pending' && service?.packageOnly) ||
    sales.some((s) => saleValue(s.saleId) === handPicked)
  const charge =
    !patientId || !serviceId ? '' : keep ? handPicked! : suggested ? saleValue(suggested) : ''
  const sale = sales.find((s) => saleValue(s.saleId) === charge) ?? null
  const chargeKind = sale ? sale.kind : charge
  // Pacote preso a um profissional (1.10d): ele vem fixo.
  const boundId = sale?.professionalId ?? null
  const boundProfessional = boundId ? (professionals.find((p) => p.id === boundId) ?? null) : null
  // Preso a quem não está na lista (saiu da equipe, ou fora do alcance): não fixa; o banco recusa
  // outro profissional e a dica manda trocar no painel da venda.
  const boundElsewhere = boundId !== null && boundProfessional === null
  const effectiveProfessionalId =
    boundProfessional?.id ??
    (serviceProfessionals.some((p) => p.id === professionalId) ? professionalId : '')
  const professional = professionals.find((p) => p.id === effectiveProfessionalId) ?? null
  // Avulso: o preço do profissional escolhido, senão o do serviço.
  const singleCents =
    service?.singlePriceCents != null
      ? (service.professionalPrices[effectiveProfessionalId] ?? service.singlePriceCents)
      : null
  const defaultPrice = singleCents !== null ? centsToInput(singleCents) : ''
  const priceKey = `${serviceId}|${effectiveProfessionalId}`
  const priceState = priceOverrideStep(override, { type: 'key', key: priceKey })
  if (priceState !== override) setOverride(priceState)
  const stepPrice = (action: PriceOverrideAction) =>
    setOverride((s) =>
      priceOverrideStep(priceOverrideStep(s, { type: 'key', key: priceKey }), action),
    )
  const price = priceState.text ?? defaultPrice

  // ---- Ocupação das salas no horário ---------------------------------------------------------
  const occupancyKey =
    rooms.length > 0 && DAY.test(date) && TIME.test(time) && validDuration
      ? `${date}|${time}|${minutes}`
      : null

  useEffect(() => {
    if (!occupancyKey) return
    const [day, start, length] = occupancyKey.split('|')
    let stale = false
    const timer = setTimeout(async () => {
      try {
        const result = await getRoomOccupancy(clinic, {
          date: day,
          time: start,
          durationMin: Number(length),
        })
        if (!stale && result.ok) setOccupied({ key: occupancyKey, rooms: result.rooms })
      } catch {
        // Sem a ocupação a lista mostra só os nomes: o banco confere a lotação ao gravar.
      }
    }, 300)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [occupancyKey, clinic])

  // ---- Envio ---------------------------------------------------------------------------------
  const [state, dispatch, pending] = useActionState<PanelState, FormData>(
    async (previous, form) => {
      const slot = SLOT_FIELDS.map((name) => String(form.get(name) ?? '')).join('|')
      let result: AppointmentState
      try {
        result = await createAppointment(clinic, previous, form)
      } catch {
        result = { ...INITIAL_APPOINTMENT_STATE, error: 'generic' }
      }
      if (result.ok) {
        onCreated()
        onClose()
      }
      return { ...result, slot }
    },
    { ...INITIAL_APPOINTMENT_STATE, slot: '' },
  )
  const slot = [serviceId, effectiveProfessionalId, date, time, duration].join('|')
  const issues = state.slot === slot ? state.issues : []
  const errorText = (key: string | undefined | null) =>
    key
      ? t.has(`errors.${key}` as never)
        ? t(`errors.${key}` as never)
        : t('errors.generic')
      : null

  // Os avisos aparecem junto do botão, que muda de nome: traz a lista para a vista.
  const reveal = useCallback((el: HTMLDivElement | null) => {
    el?.scrollIntoView({ block: 'nearest' })
  }, [])

  const chooseService = (id: string) => {
    setServiceId(id)
    const next = services.find((s) => s.id === id)
    if (next) setDuration(String(next.durationMin))
  }

  const dayText = DAY.test(date)
    ? new Intl.DateTimeFormat(format.locale, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      }).format(new Date(`${date}T00:00:00Z`))
    : null
  const subtitle = [
    dayText,
    TIME.test(time) ? (endsAt ? `${time}–${endsAt}` : time) : null,
    professional?.name,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <>
      <SidePanel
        open
        onClose={onClose}
        title={t('title')}
        subtitle={subtitle || undefined}
        actionLabel={issues.length > 0 ? t('submitAnyway') : t('submit')}
        actionFormId={formId}
        actionDisabled={pending || loadingCharges}
      >
        <form
          id={formId}
          noValidate
          action={dispatch}
          onSubmit={keepValues(dispatch)}
          className="flex flex-col gap-5"
        >
          <input type="hidden" name="client_request_id" value={requestId} />
          <input type="hidden" name="charge_kind" value={chargeKind} />
          <input type="hidden" name="sale_id" value={sale?.saleId ?? ''} />
          <input type="hidden" name="status" value={status} />
          <input type="hidden" name="status_reason_id" value={reason?.reasonId ?? ''} />
          <input type="hidden" name="status_note" value={reason?.note ?? ''} />
          <input type="hidden" name="notes" value={notes} />
          <input type="hidden" name="confirm_issues" value={issues.length > 0 ? '1' : ''} />

          {state.error ? <Alert variant="danger">{errorText(state.error)}</Alert> : null}

          <div className="flex flex-col gap-2">
            <PatientPicker
              name="patient_id"
              label={t('patient')}
              selected={patient}
              onSelect={setPatient}
            />
            {state.fieldErrors.patient ? (
              <FieldError>{errorText(state.fieldErrors.patient)}</FieldError>
            ) : null}
            {!patient && options.patientForm ? (
              <Button
                type="button"
                variant="link"
                className="self-start max-desk:min-h-11"
                onClick={() => setCreatingPatient(true)}
              >
                {t('newPatient')}
              </Button>
            ) : null}
            {createdName ? (
              <p role="status" className="text-xs text-muted-foreground">
                {t('patientCreated', { name: createdName })}
              </p>
            ) : null}
          </div>

          <Field>
            <FieldLabel htmlFor={`${formId}-service`}>{t('service')}</FieldLabel>
            <NativeSelect
              id={`${formId}-service`}
              name="service_id"
              value={serviceId}
              aria-invalid={state.fieldErrors.service ? true : undefined}
              onChange={(e) => chooseService(e.target.value)}
            >
              <NativeSelectOption value="">{t('chooseService')}</NativeSelectOption>
              {services.map((s) => (
                <NativeSelectOption key={s.id} value={s.id}>
                  {s.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {services.length === 0 ? <FieldDescription>{t('noServices')}</FieldDescription> : null}
            {state.fieldErrors.service ? (
              <FieldError>{errorText(state.fieldErrors.service)}</FieldError>
            ) : null}
          </Field>

          <ChargeSection
            ready={patientId !== '' && service !== null}
            loading={loadingCharges}
            failed={errorText(charges?.error)}
            sales={sales}
            suggested={suggested}
            value={charge}
            onChange={(value) => setPicked({ key: pickKey, value })}
            serviceName={service?.name ?? ''}
            price={price}
            onPrice={(text) => stepPrice({ type: 'price', text })}
            servicePriceCents={singleCents}
            format={format}
            error={errorText(state.fieldErrors.charge) ?? sellError}
            priceError={errorText(state.fieldErrors.price)}
            priceOverride={{
              allowed: options.canOverridePrice,
              seeMoney: options.seeMoney,
              open: priceState.open,
              onOpen: () => stepPrice({ type: 'open' }),
              onCancel: () => stepPrice({ type: 'cancel' }),
              note: priceState.note,
              onNote: (note) => stepPrice({ type: 'note', note }),
              noteError: errorText(state.fieldErrors.price_note),
            }}
            courtesy={courtesyChoice({ canCourtesy: options.canCourtesy, recorded: false })}
            packageOnly={service?.packageOnly ?? false}
            selling={openingSale}
            onSellPackage={
              options.canSell && patient && service
                ? async () => {
                    setSellError(null)
                    setOpeningSale(true)
                    try {
                      const result = await getSaleOptionsForAppointment(clinic)
                      if (result.ok && result.options) setSelling(result.options)
                      else setSellError(errorText(result.error))
                    } catch {
                      setSellError(errorText('generic'))
                    } finally {
                      setOpeningSale(false)
                    }
                  }
                : undefined
            }
          />

          <WhenSection
            professionals={boundProfessional ? [boundProfessional] : serviceProfessionals}
            professionalId={effectiveProfessionalId}
            onProfessional={setProfessionalId}
            professionalLocked={boundProfessional !== null}
            professionalHint={
              boundProfessional
                ? t('boundProfessional', { name: boundProfessional.name })
                : boundElsewhere
                  ? t('errors.saleBoundProfessional')
                  : undefined
            }
            date={date}
            onDate={setDate}
            time={time}
            onTime={setTime}
            duration={duration}
            onDuration={setDuration}
            endsAt={endsAt}
            rooms={rooms}
            roomId={roomId}
            onRoom={setRoomId}
            occupancy={occupancyKey && occupied?.key === occupancyKey ? occupied.rooms : null}
            errors={{
              professional: errorText(state.fieldErrors.professional) ?? undefined,
              date: errorText(state.fieldErrors.date) ?? undefined,
              time: errorText(state.fieldErrors.time) ?? undefined,
              duration: errorText(state.fieldErrors.duration) ?? undefined,
            }}
          />

          <Accordion type="single" collapsible value={section} onValueChange={setSection}>
            <AccordionItem value="more">
              <AccordionTrigger>{t('more')}</AccordionTrigger>
              <AccordionContent className="flex flex-col gap-4">
                {options.canSetStatus ? (
                  <Choice
                    label={t('status')}
                    value={status}
                    onChange={chooseStatus}
                    options={APPOINTMENT_STATUSES.map((value) => ({ value, label: ts(value) }))}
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
                {state.fieldErrors.reason ? (
                  <FieldError>{errorText(state.fieldErrors.reason)}</FieldError>
                ) : null}
                <Field>
                  <FieldLabel htmlFor={`${formId}-notes`}>{t('notes')}</FieldLabel>
                  <Textarea
                    id={`${formId}-notes`}
                    value={notes}
                    maxLength={NOTES_MAX}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                  <FieldDescription>{t('notesHint')}</FieldDescription>
                </Field>
              </AccordionContent>
            </AccordionItem>
          </Accordion>

          {/* No fim do formulário, junto do botão que passa a ser "Agendar mesmo assim". */}
          {issues.length > 0 ? (
            <Alert variant="warn" data-testid="schedule-issues" ref={reveal}>
              <p className="font-bold">{t('issuesTitle')}</p>
              <ul className="list-disc pl-5">
                {issues.map((issue) => (
                  <li key={issue}>{t(`issues.${issue}`)}</li>
                ))}
              </ul>
            </Alert>
          ) : null}
        </form>
      </SidePanel>
      {asking ? (
        <StatusReasonDialog
          status={asking}
          creating
          patient={patient?.full_name ?? null}
          date={date}
          time={time}
          onClose={() => setAsking(null)}
          onConfirm={(choice) => {
            setStatus(asking)
            setReason(choice)
            setAsking(null)
          }}
        />
      ) : null}
      {creatingPatient && options.patientForm ? (
        <PatientForm
          {...options.patientForm}
          onCreated={(name) => setCreatedName(name)}
          onClose={() => setCreatingPatient(false)}
        />
      ) : null}
      {selling && patient && service ? (
        <NewSalePanel
          options={selling}
          patient={patient}
          serviceId={service.id}
          onClose={() => setSelling(null)}
          onRegistered={() => {
            // A venda nova passa a ser a sugerida: some a escolha feita à mão antes dela.
            setPicked(null)
            setReload((n) => n + 1)
          }}
        />
      ) : null}
    </>
  )
}
