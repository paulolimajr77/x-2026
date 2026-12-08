'use client'
// Nova venda de pacote ou de plano mensal (doc 12 §4c, §51, §59 e §63). Tudo o que vale dinheiro é
// refeito no servidor ao registrar (preço, faixas, vigências); aqui o preço é só prévia, feita
// pelas mesmas funções puras. O painel nasce com um pedido novo (client_request_id): enviar duas
// vezes não grava duas vendas.
import { useTranslations } from 'next-intl'
import { useEffect, useId, useMemo, useState, useTransition } from 'react'
import { money, type MethodOption } from '@/components/finance/shared'
import { SidePanel } from '@/components/layout/SidePanel'
import { PatientForm } from '@/components/patients/patient-form'
import { PatientPicker } from '@/components/patients/patient-picker'
import { PriceBreakdown } from '@/components/sales/price-breakdown'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import type { SlotIssue } from '@/lib/agenda/slots'
import { addDaysTo } from '@/lib/finance/recurrence'
import { centsToInput, parseMoneyInput } from '@/lib/money'
import type { PatientLabel } from '@/lib/patients/schema'
import { checkSaleSlots, registerSale } from '@/lib/sales/actions'
import {
  clampQuantity,
  generateSlots,
  previewSale,
  QUANTITY_SHORTCUTS,
  slotToAppointment,
  submitBlock,
  type RuleDraft,
  type SlotDraft,
} from '@/lib/sales/draft'
import type { NewSaleInput, PaymentMode, SaleKind } from '@/lib/sales/payload'
import type { SaleOptions } from '@/lib/sales/read'
import {
  isPricedPerProfessional,
  professionalPrice,
  professionalsForService,
} from '@/lib/services/professional-price'
import { PaymentSection, type InstallmentRow } from './payment-section'
import { ScheduleSection, shortDate } from './schedule-section'
import { Choice, Counter } from './shared'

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
}: {
  options: SaleOptions
  /** Paciente já escolhido (vindo da lista de pacientes). */
  patient?: PatientLabel | null
  onClose: () => void
  onRegistered: () => void
  /** "Vender um pacote novo": o atendimento já marcado que vira a 1ª sessão. */
  link?: { appointmentId: string; serviceId: string; seenUpdatedAt: string }
  /** Serviço já escolhido (o "Vender pacote" do Agendar, 1.10c). */
  serviceId?: string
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
  const [chosenKind, setChosenKind] = useState<SaleKind>('package')
  // O pack pronto do serviço (1.10c): o primeiro ligado vem marcado; mudar a quantidade à mão
  // desmarca (o valor volta às faixas).
  const [quantity, setQuantity] = useState(() => firstPack(services, startService)?.sessions ?? 5)
  const [packPick, setPackPick] = useState<{ serviceId: string; id: string | null } | null>(() =>
    startService
      ? { serviceId: startService, id: firstPack(services, startService)?.id ?? null }
      : null,
  )
  const [planMonths, setPlanMonths] = useState(1)
  const [startDate, setStartDate] = useState(today)
  const [when, setWhen] = useState<'later' | 'now'>('later')
  const [rules, setRules] = useState<RuleDraft[]>(() => [
    {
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
  const [discountText, setDiscountText] = useState<string | null>(null)
  const [method, setMethod] = useState('')
  const [firstPaid, setFirstPaid] = useState(false)
  const [owner, setOwner] = useState('')
  const [validUntil, setValidUntil] = useState('')
  const [section, setSection] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, startSaving] = useTransition()
  const [checked, setChecked] = useState<{ key: string; issues: SlotIssue[][] } | null>(null)
  // Profissional do pacote (1.10d): vale para o serviço em que foi escolhido.
  const [professionalPick, setProfessionalPick] = useState<{
    serviceId: string
    id: string
  } | null>(null)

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
  const canSchedule = options.canSchedule
  // Serviço com preço por profissional (1.10d): escolhe-se o profissional antes do pack, os valores
  // são os dele e o pacote fica preso a ele.
  const perProfessional = useMemo(
    () =>
      service !== null && kind === 'package' && isPricedPerProfessional(service.professionalRows),
    [service, kind],
  )
  const serviceProfessionals = useMemo(
    () =>
      service
        ? options.professionals.filter((p) =>
            professionalsForService(service.professionalRows, [p.id]).includes(p.id),
          )
        : [],
    [service, options.professionals],
  )
  const saleProfessionalId =
    perProfessional && professionalPick?.serviceId === serviceId ? professionalPick.id : ''
  const saleProfessional = options.professionals.find((p) => p.id === saleProfessionalId) ?? null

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
            professionalId: saleProfessionalId || null,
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
      saleProfessionalId,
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
            professionalRows: service.professionalRows,
            tz,
            today,
          }
        : null,
    [service, tz, today],
  )

  // Valor cheio e desconto padrão (sem a edição do desconto).
  const standard = useMemo(
    () => (baseInput && context ? previewSale(baseInput, context) : null),
    [baseInput, context],
  )
  const typedDiscount = discountText === null ? undefined : parseAmount(discountText, format.locale)
  const discountInvalid = discountText !== null && typedDiscount === null
  const priced = useMemo(
    () =>
      baseInput && context
        ? previewSale(
            typedDiscount != null ? { ...baseInput, discountCents: typedDiscount } : baseInput,
            context,
          )
        : null,
    [baseInput, context, typedDiscount],
  )
  const sale = priced?.ok ? priced.payload.sale : null
  const standardSale = standard?.ok ? standard.payload.sale : null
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
  // Pacote preso: as sessões são todas com o profissional da venda.
  const boundRules = useMemo(
    () =>
      saleProfessionalId ? rules.map((r) => ({ ...r, professionalId: saleProfessionalId })) : rules,
    [rules, saleProfessionalId],
  )
  const generated: SlotDraft[] = useMemo(
    () =>
      scheduling && sale
        ? generateSlots(boundRules, sale.periodStart ?? today, sale.quantity, tz, sale.periodEnd)
        : [],
    [scheduling, sale, boundRules, today, tz],
  )
  const slots: SlotDraft[] = generated.map((slot, i) => {
    const edited =
      slotEdits.key === slotsKey && slotEdits.items[i] ? { ...slot, ...slotEdits.items[i] } : slot
    return saleProfessionalId ? { ...edited, professionalId: saleProfessionalId } : edited
  })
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
      discountInvalid,
      scheduleNow: when === 'now' && canSchedule,
      slots: appointments,
    })
    if (block === 'invalid_discount') return setError(te('invalidValue'))
    if (block === 'pick_professional') return setError(t('pickProfessional'))
    const draft = {
      ...baseInput,
      scheduleNow: scheduling,
      ...(link
        ? { linkAppointmentId: link.appointmentId, linkSeenUpdatedAt: link.seenUpdatedAt }
        : {}),
      ...(typedDiscount != null ? { discountCents: typedDiscount } : {}),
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
        onRegistered()
        onClose()
      } else {
        setError(te.has(result.error as never) ? te(result.error as never) : te('generic'))
      }
    })
  }
  const message = (code: string) => {
    const key = (
      {
        discount_exceeds_total: 'discountExceedsTotal',
        installments_mismatch: 'installmentsMismatch',
        invalid_quantity: 'invalidQuantity',
        service_not_sold: 'serviceNotSold',
        term_not_offered: 'termNotOffered',
        per_session_only_package: 'perSessionOnlyPackage',
        appointments_exceed_quantity: 'appointmentsExceedQuantity',
        pack_mismatch: 'packMismatch',
        sale_professional_required: 'saleProfessionalRequired',
        professional_not_in_service: 'professionalNotInService',
      } as Record<string, string>
    )[code]
    return key && te.has(key as never) ? te(key as never) : te('invalidValue')
  }

  // ---- Mudanças que mexem em mais de um campo -------------------------------------------------
  const chooseService = (id: string) => {
    setServiceId(id)
    const next = services.find((s) => s.id === id)
    if (!next) return
    setDiscountText(null)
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
    setDiscountText(null)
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

  const plan = service?.terms ?? []
  // Os chips mostram o valor do profissional escolhido (1.10d).
  const packs =
    service && saleProfessionalId
      ? professionalPrice(service, service.packs, service.professionalRows, saleProfessionalId)
          .packs
      : (service?.packs ?? [])
  const singleCents =
    service && saleProfessionalId
      ? professionalPrice(service, [], service.professionalRows, saleProfessionalId)
          .singlePriceCents
      : (service?.singlePriceCents ?? 0)
  const perWeek = service?.planSessionsPerWeek ?? 0
  const defaultDiscountText = centsToInput(standardSale?.discountCents ?? 0)
  const methodLabel = (key: string, list: MethodOption[]) =>
    list.find((m) => m.key === key)?.label ?? t('noMethod')
  const date = (day: string) => shortDate(day, format.locale)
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
        actionDisabled={pending}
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

          <div className="flex flex-col gap-2">
            {link ? (
              // O paciente é o do atendimento: não se troca.
              <p className="text-sm">
                <span className="font-bold text-ink">{t('patient')}: </span>
                {patient?.full_name}
              </p>
            ) : (
              <PatientPicker
                name="patient_id"
                label={t('patient')}
                selected={patient}
                onSelect={setPatient}
              />
            )}
            {!patient && options.patientForm ? (
              <Button
                type="button"
                variant="link"
                className="self-start"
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
              value={serviceId}
              disabled={Boolean(link)}
              onChange={(e) => chooseService(e.target.value)}
            >
              <NativeSelectOption value="">{t('chooseService')}</NativeSelectOption>
              {services.map((s) => (
                <NativeSelectOption
                  key={s.id}
                  value={s.id}
                  disabled={!s.sellsPackage && !s.sellsPlan}
                >
                  {s.sellsPackage || s.sellsPlan ? s.name : t('singleOnly', { name: s.name })}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {services.length === 0 ? <FieldDescription>{t('noServices')}</FieldDescription> : null}
            {services.some((s) => !s.sellsPackage && !s.sellsPlan) ? (
              <FieldDescription>{t('singleOnlyHint')}</FieldDescription>
            ) : null}
          </Field>

          {service && sold ? (
            <>
              {!link && service.sellsPackage && service.sellsPlan ? (
                <Choice<SaleKind>
                  label={t('kind')}
                  value={kind}
                  onChange={chooseKind}
                  options={[
                    { value: 'package', label: t('kinds.package') },
                    { value: 'plan', label: t('kinds.plan') },
                  ]}
                />
              ) : null}

              {perProfessional ? (
                <Field>
                  <FieldLabel htmlFor={`${formId}-professional`}>
                    {t('saleProfessional')}
                  </FieldLabel>
                  <NativeSelect
                    id={`${formId}-professional`}
                    value={saleProfessionalId}
                    onChange={(e) => {
                      setProfessionalPick({ serviceId, id: e.target.value })
                      setDiscountText(null)
                      setInstallmentEdit(null)
                    }}
                  >
                    <NativeSelectOption value="">{t('chooseProfessional')}</NativeSelectOption>
                    {serviceProfessionals.map((p) => (
                      <NativeSelectOption key={p.id} value={p.id}>
                        {p.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <FieldDescription>{t('saleProfessionalHint')}</FieldDescription>
                </Field>
              ) : null}

              {kind === 'package' && (!perProfessional || saleProfessionalId) ? (
                <div className="flex flex-col gap-2">
                  {packs.length > 0 ? (
                    <Field>
                      <FieldLabel id={`${formId}-packs`}>{t('packs.label')}</FieldLabel>
                      <div
                        role="radiogroup"
                        aria-labelledby={`${formId}-packs`}
                        className="flex flex-wrap gap-2"
                      >
                        {packs.map((pack) => {
                          const checked = pack.id === packId
                          return (
                            <Button
                              key={pack.id}
                              type="button"
                              role="radio"
                              aria-checked={checked}
                              variant={checked ? 'default' : 'outline'}
                              className="min-h-11"
                              onClick={() => {
                                setPackPick({ serviceId, id: pack.id })
                                setQuantity(pack.sessions)
                                setDiscountText(null)
                              }}
                            >
                              {t('packs.option', {
                                sessions: pack.sessions,
                                total: money(pack.totalCents, format),
                              })}
                            </Button>
                          )
                        })}
                        <Button
                          type="button"
                          role="radio"
                          aria-checked={packId === null}
                          variant={packId === null ? 'default' : 'outline'}
                          className="min-h-11"
                          onClick={() => {
                            setPackPick({ serviceId, id: null })
                            setDiscountText(null)
                          }}
                        >
                          {t('packs.other')}
                        </Button>
                      </div>
                    </Field>
                  ) : null}
                  <Counter
                    label={t('quantity')}
                    value={quantity}
                    onChange={(n) => {
                      setQuantity(clampQuantity(n))
                      setPackPick({ serviceId, id: null })
                      setDiscountText(null)
                    }}
                    min={1}
                    max={999}
                    shortcuts={QUANTITY_SHORTCUTS}
                    minusLabel={t('quantityMinus')}
                    plusLabel={t('quantityPlus')}
                  />
                  {standardSale ? (
                    <p className="text-sm font-semibold text-ink" data-testid="quantity-line">
                      {t('quantityLine', {
                        count: standardSale.quantity,
                        total: money(
                          standardSale.fullPriceCents - standardSale.discountCents,
                          format,
                        ),
                        unit: money(
                          Math.floor(
                            (standardSale.fullPriceCents - standardSale.discountCents) /
                              standardSale.quantity,
                          ),
                          format,
                        ),
                      })}
                    </p>
                  ) : null}
                  {packs.length > 0 && packId === null ? (
                    <p className="text-xs font-semibold text-warn" role="status">
                      {t('packs.outsidePack')}
                    </p>
                  ) : null}
                  {sale && service ? (
                    <PriceBreakdown
                      singleCents={singleCents}
                      qty={sale.quantity}
                      totalCents={sale.totalCents}
                      currency={format.currency}
                      locale={format.locale}
                      source={typedDiscount != null ? 'manual' : packId ? 'pack' : 'tier'}
                    />
                  ) : null}
                </div>
              ) : kind === 'package' ? null : (
                <div className="flex flex-col gap-3">
                  <Field>
                    <FieldLabel id={`${formId}-term`}>{t('term')}</FieldLabel>
                    <div
                      role="radiogroup"
                      aria-labelledby={`${formId}-term`}
                      className="flex flex-wrap gap-2"
                    >
                      {plan.map((term) => (
                        <Button
                          key={term.months}
                          type="button"
                          role="radio"
                          aria-checked={term.months === planMonths}
                          variant={term.months === planMonths ? 'default' : 'outline'}
                          className="h-auto min-h-11 flex-col gap-0 py-1.5"
                          onClick={() => {
                            setPlanMonths(term.months)
                            setDiscountText(null)
                          }}
                        >
                          <span>{t('termOption', { months: term.months })}</span>
                          <span className="text-xs font-normal">
                            {t('termPerMonth', {
                              amount: money(term.monthlyPriceCents, format),
                            })}
                          </span>
                        </Button>
                      ))}
                    </div>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${formId}-start`}>{t('startDate')}</FieldLabel>
                    <Input
                      id={`${formId}-start`}
                      type="date"
                      min={today}
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value || today)}
                    />
                  </Field>
                  {standardSale?.periodStart && standardSale.periodEnd ? (
                    <p className="text-sm font-semibold text-ink" data-testid="period-line">
                      {t('periodLine', {
                        start: date(standardSale.periodStart),
                        end: date(standardSale.periodEnd),
                        sessions: standardSale.quantity,
                        perWeek,
                      })}
                    </p>
                  ) : null}
                </div>
              )}

              {canSchedule ? (
                <div className="flex flex-col gap-3">
                  <Choice<'later' | 'now'>
                    label={t('when')}
                    value={when}
                    onChange={setWhen}
                    options={[
                      { value: 'later', label: t('later') },
                      { value: 'now', label: t('now') },
                    ]}
                  />
                  {when === 'now' ? (
                    <ScheduleSection
                      rules={rules}
                      onRules={setRules}
                      slots={slots}
                      onSlot={changeSlot}
                      issues={issues}
                      expected={sale?.quantity ?? 0}
                      professionals={
                        saleProfessional
                          ? [saleProfessional]
                          : service.professionalRows.professionals.length > 0
                            ? serviceProfessionals
                            : options.professionals
                      }
                      rooms={options.rooms}
                    />
                  ) : null}
                </div>
              ) : null}

              <PaymentSection
                format={format}
                symbol={symbol}
                fullCents={sale?.fullPriceCents ?? standardSale?.fullPriceCents ?? null}
                discountCents={sale?.discountCents ?? null}
                totalCents={totalCents}
                unitCents={sale?.unitPriceCents ?? null}
                canPerSession={kind === 'package'}
                discountText={discountText}
                defaultDiscountText={defaultDiscountText}
                onDiscountText={setDiscountText}
                discountError={
                  discountInvalid
                    ? te('invalidValue')
                    : priced && !priced.ok && priced.code === 'discount_exceeds_total'
                      ? te('discountExceedsTotal')
                      : null
                }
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

              <Accordion type="single" collapsible value={section} onValueChange={setSection}>
                <AccordionItem value="more">
                  <AccordionTrigger>{t('more')}</AccordionTrigger>
                  <AccordionContent className="flex flex-col gap-4">
                    <Field>
                      <FieldLabel htmlFor={`${formId}-owner`}>{t('owner')}</FieldLabel>
                      <NativeSelect
                        id={`${formId}-owner`}
                        value={owner}
                        onChange={(e) => setOwner(e.target.value)}
                      >
                        <NativeSelectOption value="">{t('noOwner')}</NativeSelectOption>
                        {options.members.map((m) => (
                          <NativeSelectOption key={m.id} value={m.id}>
                            {m.name}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    </Field>
                    {kind === 'package' ? (
                      <Field>
                        <FieldLabel htmlFor={`${formId}-valid`}>{t('validUntil')}</FieldLabel>
                        <Input
                          id={`${formId}-valid`}
                          type="date"
                          min={addDaysTo(today, 0)}
                          value={validUntil}
                          onChange={(e) => setValidUntil(e.target.value)}
                        />
                        <FieldDescription>{t('validUntilHint')}</FieldDescription>
                      </Field>
                    ) : null}
                    <Field>
                      <FieldLabel htmlFor={`${formId}-sold`}>{t('soldOn')}</FieldLabel>
                      <Input id={`${formId}-sold`} type="date" value={today} disabled readOnly />
                      <FieldDescription>{t('soldOnHint')}</FieldDescription>
                    </Field>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>

              <section
                aria-label={t('summary')}
                data-testid="sale-summary"
                className="flex flex-col gap-1.5 rounded-lg border bg-muted p-3.5 text-sm"
              >
                <h3 className="font-bold text-ink">{t('summary')}</h3>
                <p>
                  {t('summaryPatient')}: {patient?.full_name ?? '—'}
                </p>
                <p>
                  {t('summaryService')}: {service.name} ·{' '}
                  {sale
                    ? kind === 'package'
                      ? t('summaryPackage', { count: sale.quantity })
                      : t('summaryPlan', { months: sale.planMonths ?? planMonths })
                    : '—'}
                </p>
                {saleProfessional ? (
                  <p data-testid="sale-summary-professional">
                    {t('summaryProfessional', { name: saleProfessional.name })}
                  </p>
                ) : null}
                <p>
                  {scheduling && slots.length > 0
                    ? t('summaryAppointments', { count: slots.length })
                    : t(link ? 'linkHint' : 'summaryNoAppointments')}
                </p>
                <p>
                  {t('summaryPayment')}: {t(`modes.${mode}`)}
                  {mode === 'installments'
                    ? ` · ${t('countShortcut', { count: rows.length })}`
                    : ''}
                  {method ? ` · ${methodLabel(method, options.methods)}` : ''}
                </p>
                <p className="font-bold text-ink">
                  {t('total')}: {totalCents === null ? '—' : money(totalCents, format)}
                </p>
              </section>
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
