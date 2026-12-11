'use client'
// Nova venda de pacote ou de plano mensal (doc 12 §4c, §51, §59 e §63). Tudo o que vale dinheiro é
// refeito no servidor ao registrar (preço, faixas, vigências); aqui o preço é só prévia, feita
// pelas mesmas funções puras. O painel nasce com um pedido novo (client_request_id): enviar duas
// vezes não grava duas vendas.
import { useTranslations } from 'next-intl'
import { isoWeekday } from '@/lib/clinic/holidays'
import { useEffect, useId, useMemo, useState, useTransition } from 'react'
import { money } from '@/components/finance/shared'
import { SidePanel } from '@/components/layout/SidePanel'
import { PatientForm } from '@/components/patients/patient-form'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import type { SlotIssue } from '@/lib/agenda/slots'
import { centsToInput, parseMoneyInput } from '@/lib/money'
import type { PatientLabel } from '@/lib/patients/schema'
import { checkSaleSlots, registerSale } from '@/lib/sales/actions'
import type { PlanRenewal } from '@/lib/sales/renew'
import {
  saleSlots,
  usableRules,
  previewSale,
  slotHourMissing,
  slotToAppointment,
  submitBlock,
  type RuleDraft,
  type SlotDraft,
} from '@/lib/sales/draft'
import {
  SALE_ERROR_KEYS,
  type NewSaleInput,
  type PaymentMode,
  type SaleKind,
} from '@/lib/sales/payload'
import type { SaleOptions } from '@/lib/sales/read'
import { sessionCharges } from '@/lib/sales/session-charges'
import { professionalsForService } from '@/lib/services/professional-price'
import { PaymentSection, type InstallmentRow } from './payment-section'
import { MoreSection } from './more-section'
import { OfferSection } from './offer-section'
import { PatientServiceSection } from './patient-service-section'
import { WhenSection } from './schedule-section'
import { SummarySection } from './summary-section'

type SlotEdits = { key: string; items: Record<number, Partial<SlotDraft>> }
type InstallmentEdit = { key: string; rows: InstallmentRow[] }

const parseAmount = (text: string, locale: SaleOptions['money']['locale']) =>
  parseMoneyInput(text, locale)

/** O primeiro pack pronto ligado do serviço (vem marcado). */
const firstPack = (services: SaleOptions['services'], id: string) =>
  services.find((s) => s.id === id)?.packs[0] ?? null

export function NewSalePanel({
  options,
  patient: initialPatient = null,
  onClose,
  onRegistered,
  link,
  serviceId: initialServiceId,
  slot,
  renewal,
}: {
  options: SaleOptions
  /** Paciente já escolhido (vindo da lista de pacientes). */
  patient?: PatientLabel | null
  onClose: () => void
  /** `appointments`: quantas marcações a própria venda criou ("Agendar agora"). */
  onRegistered: (info: { appointments: number }) => void
  /** "Vender um pacote novo": o atendimento já marcado que vira a 1ª sessão. */
  link?: { appointmentId: string; serviceId: string; seenUpdatedAt: string }
  /** Serviço já escolhido (o "Vender pacote" do Agendar, 1.10c). */
  serviceId?: string
  /** O horário que o Agendar estava marcando: vira o 1º horário fixo e o início (1.42). */
  slot?: { date: string; time: string; professionalId: string; roomId: string }
  /** "Renovar plano" (1.42): abre no plano, com a mesma duração (se ainda oferecida) e o início. */
  renewal?: PlanRenewal
}) {
  const t = useTranslations('sales.panel')
  const te = useTranslations('sales.errors')
  const clinic = useRenderedClinic()
  const formId = useId()
  const { services, today, tz, money: format } = options
  const symbol = format.currency === 'EUR' ? '€' : 'R$'

  // Um pedido por painel aberto: o banco não grava o mesmo pedido duas vezes.
  const [requestId] = useState(() => crypto.randomUUID())
  const [patient, setPatient] = useState<PatientLabel | null>(initialPatient)
  const [creatingPatient, setCreatingPatient] = useState(false)
  const [createdName, setCreatedName] = useState<string | null>(null)
  const startService = link?.serviceId ?? initialServiceId ?? ''
  const [serviceId, setServiceId] = useState(startService)
  const [chosenKind, setChosenKind] = useState<SaleKind>(renewal ? 'plan' : 'package')
  // O pack pronto do serviço (1.10c): o primeiro ligado vem marcado. Desde a 1.33 o pacote só se
  // vende por pack cadastrado (sem outra quantidade e sem desconto).
  const [quantity, setQuantity] = useState(() => firstPack(services, startService)?.sessions ?? 5)
  const [packPick, setPackPick] = useState<{ serviceId: string; id: string | null } | null>(() =>
    startService
      ? { serviceId: startService, id: firstPack(services, startService)?.id ?? null }
      : null,
  )
  const [planMonths, setPlanMonths] = useState(() =>
    services.find((s) => s.id === startService)?.terms.some((x) => x.months === renewal?.months)
      ? renewal!.months!
      : 1,
  )
  const [startDate, setStartDate] = useState(renewal?.startDate ?? slot?.date ?? today)
  const [when, setWhen] = useState<'later' | 'now'>('later')
  const [rules, setRules] = useState<RuleDraft[]>(() => [
    slot
      ? {
          weekday: isoWeekday(slot.date),
          time: slot.time,
          professionalId: slot.professionalId,
          roomId: slot.roomId,
        }
      : {
          weekday: 1,
          time: '09:00',
          professionalId: options.professionals.length === 1 ? options.professionals[0].id : '',
          roomId: '',
        },
  ])
  const [slotEdits, setSlotEdits] = useState<SlotEdits>({ key: '', items: {} })
  const [mode, setMode] = useState<PaymentMode>('upfront')
  const [count, setCount] = useState(2)
  const [firstDue, setFirstDue] = useState(today)
  const [installmentEdit, setInstallmentEdit] = useState<InstallmentEdit | null>(null)
  const [method, setMethod] = useState('')
  const [firstPaid, setFirstPaid] = useState(false)
  // Abre com quem está logado, se ele está na equipe ativa (1.46).
  const [owner, setOwner] = useState(
    options.members.some((m) => m.id === options.currentUserId)
      ? (options.currentUserId ?? '')
      : '',
  )
  const [validUntil, setValidUntil] = useState('')
  const [section, setSection] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, startSaving] = useTransition()
  const [checked, setChecked] = useState<{ key: string; issues: SlotIssue[][] } | null>(null)
  const service = services.find((s) => s.id === serviceId) ?? null
  // A escolha vale para o serviço em que foi feita (o servidor confere o pack de novo).
  const packId = packPick?.serviceId === serviceId ? packPick.id : null
  const kind: SaleKind = link
    ? 'package'
    : service && service.sellsPackage !== service.sellsPlan
      ? service.sellsPackage
        ? 'package'
        : 'plan'
      : chosenKind
  const sold =
    service !== null && (link ? service.sellsPackage : service.sellsPackage || service.sellsPlan)
  // Serviço de pacote sem nenhum pack ligado: não se vende; o aviso leva ao cadastro (1.33).
  const noPack = service !== null && sold && kind === 'package' && service.packs.length === 0
  const canSchedule = options.canSchedule
  const usable = useMemo(() => usableRules(rules), [rules])
  const closedSet = useMemo(() => new Set(options.closedDays), [options.closedDays])
  // Só quem faz o serviço (1.10d; sem lista, todos).
  const serviceProfessionals = useMemo(
    () =>
      service
        ? options.professionals.filter((p) =>
            professionalsForService(service.professionalRows, [p.id]).includes(p.id),
          )
        : [],
    [service, options.professionals],
  )
  // ---- A conta (prévia) --------------------------------------------------------------------
  const baseInput: NewSaleInput | null = useMemo(
    () =>
      service && sold
        ? {
            clientRequestId: requestId,
            patientId: patient?.id ?? '',
            serviceId: service.id,
            kind,
            ...(kind === 'package' ? { quantity, packId } : { planMonths, startDate }),
            // As sessões do plano são os dias dos horários fixos que caem no período (1.42).
            ...(kind === 'plan' && when === 'now' && canSchedule ? { schedule: usable } : {}),
            validUntil: kind === 'package' && validUntil ? validUntil : null,
            paymentMode: kind === 'plan' && mode === 'per_session' ? 'upfront' : mode,
            installmentCount: count,
            firstDue,
            paymentMethod: method || null,
            firstPaid: firstPaid && options.canFirstPaid,
            salesOwnerUserId: owner || null,
          }
        : null,
    [
      service,
      sold,
      requestId,
      patient,
      kind,
      quantity,
      packId,
      planMonths,
      startDate,
      validUntil,
      mode,
      count,
      firstDue,
      method,
      firstPaid,
      options.canFirstPaid,
      owner,
      when,
      canSchedule,
      usable,
    ],
  )
  const context = useMemo(
    () =>
      service
        ? {
            service,
            tiers: service.tiers,
            terms: service.terms,
            packs: service.packs,
            tz,
            today,
          }
        : null,
    [service, tz, today],
  )

  const priced = useMemo(
    () => (baseInput && context ? previewSale(baseInput, context) : null),
    [baseInput, context],
  )
  const sale = priced?.ok ? priced.payload.sale : null
  const totalCents = sale?.totalCents ?? null

  // ---- Parcelas ----------------------------------------------------------------------------
  const autoRows: InstallmentRow[] = useMemo(
    () =>
      priced?.ok
        ? priced.payload.installments.map((i) => ({
            amount: centsToInput(i.amountCents),
            due: i.dueDate,
          }))
        : [],
    [priced],
  )
  const installmentKey = `${mode}|${totalCents}|${count}|${firstDue}`
  const rows = installmentEdit?.key === installmentKey ? installmentEdit.rows : autoRows
  const edited = installmentEdit?.key === installmentKey
  const parsedRows = rows.map((r) => parseAmount(r.amount, format.locale))
  const sumCents = parsedRows.every((v) => v !== null)
    ? (parsedRows as number[]).reduce((a, b) => a + b, 0)
    : null

  // ---- Atendimentos ("Agendar agora") --------------------------------------------------------
  const scheduling = when === 'now' && canSchedule && sale !== null
  const slotsKey = JSON.stringify([
    rules,
    sale?.periodStart ?? startDate,
    sale?.quantity,
    sale?.periodEnd,
  ])
  const { slots: generated, skipped: closedSkipped } = useMemo(
    () =>
      scheduling && sale
        ? saleSlots(rules, sale, sale.periodStart ?? slot?.date ?? today, tz, closedSet)
        : { slots: [], skipped: 0 },
    [scheduling, sale, rules, today, slot, tz, closedSet],
  )
  const slots: SlotDraft[] = generated.map((slot, i) =>
    slotEdits.key === slotsKey && slotEdits.items[i] ? { ...slot, ...slotEdits.items[i] } : slot,
  )
  const appointments = slots.map((slot) => slotToAppointment(slot, tz))
  const slotsComplete = appointments.every((a) => a !== null)
  const checkKey = JSON.stringify(
    appointments.map((a) => (a ? [a.startsAt.toISOString(), a.professionalId] : null)),
  )

  // Avisos dos horários: conferidos no servidor, sem pressa (e sem travar a venda).
  useEffect(() => {
    if (!scheduling || !service || appointments.length === 0 || !slotsComplete) return
    const timer = setTimeout(async () => {
      try {
        const result = await checkSaleSlots(clinic, {
          serviceId: service.id,
          slots: appointments.map((a) => ({
            startsAt: a!.startsAt.toISOString(),
            professionalId: a!.professionalId,
          })),
        })
        if (result.ok) setChecked({ key: checkKey, issues: result.issues })
      } catch {
        // Sem aviso: a conferência é só conforto, o banco confere ao registrar.
      }
    }, 400)
    return () => clearTimeout(timer)
    // appointments deriva de checkKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkKey, scheduling, service, clinic, slotsComplete])
  const issues = checked?.key === checkKey ? checked.issues : null
  // Fora do horário do profissional não se força: a venda só segue com outro horário.
  const offHours = issues?.some((list) => list.includes('professional_off')) ?? false

  // ---- Envio ---------------------------------------------------------------------------------
  const submit = () => {
    setError(null)
    if (!patient) return setError(t('pickPatient'))
    if (!service || !sold || !baseInput) return setError(t('pickService'))
    if (!sale) return setError(priced && !priced.ok ? message(priced.code) : te('invalidValue'))
    if (mode === 'installments' && edited && sumCents !== sale.totalCents) {
      return setError(t('checkInstallments'))
    }
    const block = submitBlock({
      scheduleNow: when === 'now' && canSchedule,
      slots: appointments,
    })
    if (block === 'pick_professional') return setError(t('pickProfessional'))
    const draft = {
      ...baseInput,
      scheduleNow: scheduling,
      ...(link
        ? { linkAppointmentId: link.appointmentId, linkSeenUpdatedAt: link.seenUpdatedAt }
        : {}),
      ...(mode === 'installments' && edited
        ? {
            installments: rows.map((r, i) => ({
              amountCents: parsedRows[i] ?? 0,
              dueDate: r.due,
            })),
          }
        : {}),
      ...(scheduling
        ? {
            appointments: appointments.map((a) => ({
              startsAt: a!.startsAt.toISOString(),
              professionalId: a!.professionalId,
              roomId: a!.roomId,
            })),
          }
        : {}),
    }
    startSaving(async () => {
      const result = await registerSale(clinic, draft)
      if (result.ok) {
        onRegistered({ appointments: scheduling ? appointments.length : 0 })
        onClose()
      } else {
        setError(te.has(result.error as never) ? te(result.error as never) : te('generic'))
      }
    })
  }
  const message = (code: string) => {
    const key = SALE_ERROR_KEYS[code]
    return key && te.has(key as never) ? te(key as never) : te('invalidValue')
  }

  // ---- Mudanças que mexem em mais de um campo -------------------------------------------------
  const chooseService = (id: string) => {
    setServiceId(id)
    const next = services.find((s) => s.id === id)
    if (!next) return
    setInstallmentEdit(null)
    const pack = next.packs[0] ?? null
    setPackPick({ serviceId: id, id: pack?.id ?? null })
    if (pack) setQuantity(pack.sessions)
    if (next.sellsPackage && !next.sellsPlan) setChosenKind('package')
    if (next.sellsPlan && !next.sellsPackage) {
      setChosenKind('plan')
      setMode((m) => (m === 'per_session' ? 'upfront' : m))
    }
    if (next.sellsPlan && !next.terms.some((term) => term.months === planMonths)) {
      setPlanMonths(next.terms[0]?.months ?? 1)
    }
  }
  const chooseKind = (next: SaleKind) => {
    setChosenKind(next)
    if (next === 'plan') setMode((m) => (m === 'per_session' ? 'upfront' : m))
  }
  const changeRow = (index: number, change: Partial<InstallmentRow>) =>
    setInstallmentEdit({
      key: installmentKey,
      rows: rows.map((r, i) => (i === index ? { ...r, ...change } : r)),
    })
  const changeSlot = (index: number, change: Partial<SlotDraft>) =>
    setSlotEdits({
      key: slotsKey,
      items: {
        ...(slotEdits.key === slotsKey ? slotEdits.items : {}),
        [index]: { ...(slotEdits.key === slotsKey ? slotEdits.items[index] : {}), ...change },
      },
    })

  const title = sale ? t('save', { total: money(sale.totalCents, format) }) : t('saveEmpty')

  return (
    <>
      <SidePanel
        open
        onClose={onClose}
        title={t(link ? 'linkTitle' : 'title')}
        subtitle={t(link ? 'linkHint' : 'subtitle')}
        actionLabel={title}
        actionFormId={formId}
        actionDisabled={pending || noPack || offHours}
      >
        <form
          id={formId}
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          {error ? <Alert variant="danger">{error}</Alert> : null}

          <PatientServiceSection
            formId={formId}
            linked={Boolean(link)}
            patient={patient}
            onPatient={setPatient}
            canCreatePatient={Boolean(options.patientForm)}
            onCreatePatient={() => setCreatingPatient(true)}
            createdName={createdName}
            services={services}
            serviceId={serviceId}
            hasService={service !== null}
            onService={chooseService}
          />

          {service && sold ? (
            <>
              <OfferSection
                formId={formId}
                service={service}
                linked={Boolean(link)}
                kind={kind}
                onKind={chooseKind}
                noPack={noPack}
                canEditServices={options.canEditServices}
                packId={packId}
                onPack={(pack) => {
                  setPackPick({ serviceId, id: pack.id })
                  setQuantity(pack.sessions)
                }}
                planMonths={planMonths}
                onPlanMonths={setPlanMonths}
                startDate={startDate}
                onStartDate={setStartDate}
                today={today}
                standardSale={sale}
                format={format}
              />

              {canSchedule ? (
                <WhenSection
                  when={when}
                  onWhen={setWhen}
                  rules={rules}
                  onRules={setRules}
                  slots={slots}
                  onSlot={changeSlot}
                  issues={issues}
                  missingHour={slots.map((slot) => slotHourMissing(slot, tz))}
                  expected={sale?.quantity ?? 0}
                  closedSkipped={closedSkipped}
                  ruleLimit={kind === 'plan' ? (service.planSessionsPerWeek ?? null) : null}
                  professionals={serviceProfessionals}
                  rooms={options.rooms}
                />
              ) : null}

              <PaymentSection
                format={format}
                symbol={symbol}
                fullCents={sale?.fullPriceCents ?? null}
                discountCents={sale?.discountCents ?? null}
                totalCents={totalCents}
                sessionAmounts={
                  kind === 'package' && sale ? sessionCharges(sale.totalCents, sale.quantity) : null
                }
                closedPack={kind === 'package'}
                canPerSession={kind === 'package'}
                mode={mode}
                onMode={setMode}
                count={count}
                onCount={setCount}
                firstDue={firstDue}
                onFirstDue={setFirstDue}
                rows={rows}
                onRow={changeRow}
                sumCents={sumCents}
                methods={options.methods}
                method={method}
                onMethod={setMethod}
                firstPaid={firstPaid}
                onFirstPaid={setFirstPaid}
                canFirstPaid={options.canFirstPaid}
              />

              <MoreSection
                formId={formId}
                section={section}
                onSection={setSection}
                owner={owner}
                onOwner={setOwner}
                members={options.members}
                showValidUntil={kind === 'package'}
                validUntil={validUntil}
                onValidUntil={setValidUntil}
                today={today}
              />

              <SummarySection
                patientName={patient?.full_name ?? null}
                serviceName={service.name}
                sale={sale}
                kind={kind}
                planMonths={planMonths}
                appointments={scheduling ? slots.length : 0}
                linked={Boolean(link)}
                mode={mode}
                installments={rows.length}
                method={method}
                methods={options.methods}
                totalCents={totalCents}
                format={format}
              />
            </>
          ) : null}
        </form>
      </SidePanel>
      {creatingPatient && options.patientForm ? (
        <PatientForm
          {...options.patientForm}
          onCreated={(name) => setCreatedName(name)}
          onClose={() => setCreatingPatient(false)}
        />
      ) : null}
    </>
  )
}
