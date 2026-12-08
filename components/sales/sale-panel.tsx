'use client'
// Painel lateral da venda (1.20, ampliado na 1.29). Abre pela lista de vendas e pela ficha do
// paciente. Topo: falta receber, recebido, total (lápis) e atendimentos restantes (lápis). Abas:
// Atendimentos (abre o atendimento; "Novo atendimento"), Pagamentos (abre o lançamento; "Novo
// lançamento"), Resumo (os dados, o profissional e a edição de responsável e validade) e
// Histórico (os ajustes). Rodapé: "Agendar" e "Registrar <valor>". Menu "…": Imprimir, Ver
// paciente, Trocar profissional e Cancelar venda. As cobranças vêm de public.sale_installments
// (sem nome do paciente nem total; valor só com sales.finance_view). O paciente segue o que a
// lista já escondeu: nome nulo vira "Paciente restrito". Tudo é conferido de novo no servidor.
import { PencilIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useState, useTransition } from 'react'
import { AppointmentPanel } from '@/components/agenda/appointment-panel'
import { SchedulePanel } from '@/components/agenda/schedule-panel'
import { EntryLauncher } from '@/components/finance/entry-launcher'
import { EntryPanel } from '@/components/finance/entry-panel'
import { fullDay, money, type Money } from '@/components/finance/shared'
import { keepValues } from '@/components/forms/keep-values'
import { MoreMenu, type MoreMenuItem } from '@/components/layout/MoreMenu'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { ScheduleOptions } from '@/lib/agenda/schedule-options'
import { getNewEntryOptions, type NewEntryOptions } from '@/lib/finance/entry-panel-actions'
import { getSalePanelData, updateSaleDetails, type SalePanelResult } from '@/lib/sales/list-actions'
import { saleNumbers } from '@/lib/sales/sale-numbers'
import { AdjustSaleDialog } from './adjust-sale-dialog'
import { CancelSaleDialog } from './cancel-sale-dialog'
import { ChangeProfessionalDialog } from './change-professional-dialog'
import type { SalesRow } from './sales-table'

const ERROR_KEYS: Record<
  string,
  | 'errors.clinicChanged'
  | 'errors.forbidden'
  | 'errors.generic'
  | 'errors.notFound'
  | 'errors.invalidValue'
  | 'errors.saleCancelled'
  | 'errors.invalidOwner'
  | 'errors.invalidReference'
> = {
  clinicChanged: 'errors.clinicChanged',
  forbidden: 'errors.forbidden',
  generic: 'errors.generic',
  notFound: 'errors.notFound',
  invalidValue: 'errors.invalidValue',
  saleCancelled: 'errors.saleCancelled',
  invalidOwner: 'errors.invalidOwner',
  invalidReference: 'errors.invalidReference',
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 gap-y-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 font-semibold break-words text-ink">{value}</dd>
    </div>
  )
}

/** Um número do topo; com lápis quando a pessoa pode editar. */
function Figure({
  label,
  value,
  editLabel,
  onEdit,
  testId,
}: {
  label: string
  value: string
  editLabel?: string
  onEdit?: () => void
  testId: string
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-lg border p-2.5" data-testid={testId}>
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="flex items-center justify-between gap-1">
        <strong className="min-w-0 text-base break-words text-ink">{value}</strong>
        {onEdit ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 max-desk:size-11"
            aria-label={editLabel}
            onClick={onEdit}
          >
            <PencilIcon aria-hidden="true" />
          </Button>
        ) : null}
      </span>
    </div>
  )
}

type Sub =
  | { kind: 'adjust'; field: 'total' | 'quantity' }
  | { kind: 'entry'; entryId: string; mode: 'open' | 'pay' }
  | { kind: 'newEntry'; options: NewEntryOptions }
  | { kind: 'appointment'; id: string }
  | { kind: 'schedule' }
  | { kind: 'change' }
  | { kind: 'cancel' }

export function SalePanel({
  sale,
  timezone,
  showMoney,
  format,
  canEdit,
  canCancel,
  scheduleOptions = null,
  onClose,
  onSaved,
  onCancelled,
}: {
  sale: SalesRow
  timezone: string
  showMoney: boolean
  format: Money
  canEdit: boolean
  canCancel: boolean
  /** Para "Agendar" e "Novo atendimento" (só com agenda.create); nulo esconde os botões. */
  scheduleOptions?: ScheduleOptions | null
  onClose: () => void
  onSaved: () => void
  onCancelled: () => void
}) {
  const t = useTranslations('sales.list')
  const ts = useTranslations('sales')
  const ta = useTranslations('agenda')
  const tf = useTranslations('finance')
  const locale = useLocale()
  const router = useRouter()
  const clinic = useRenderedClinic()
  const [data, setData] = useState<SalePanelResult | null>(null)
  // Sobe a cada gravação: o painel busca de novo e mostra o que acabou de ser salvo.
  const [reload, setReload] = useState(0)
  const [sub, setSub] = useState<Sub | null>(null)
  const [tab, setTab] = useState('appointments')
  const [notice, setNotice] = useState<'changed' | 'adjusted' | null>(null)
  const [editError, setEditError] = useState<string | null>(null)
  const [editSaved, setEditSaved] = useState(false)
  const [entryError, setEntryError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  useEffect(() => {
    let current = true
    void getSalePanelData(clinic, sale.saleId).then((next) => {
      if (current) setData(next)
    })
    return () => {
      current = false
    }
  }, [clinic, sale.saleId, reload])

  const message = (code: string) => {
    const key = ERROR_KEYS[code]
    return key ? ts(key) : ts('errors.generic')
  }

  const detail = data?.ok ? data.data : null
  const cancelled = sale.status === 'cancelled' || detail?.cancelled === true
  const when = (instant: string) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: timezone,
    }).format(new Date(instant))

  const refresh = () => {
    setReload((value) => value + 1)
    onSaved()
  }
  const closeSub = () => {
    setSub(null)
    refresh()
  }

  const numbers = detail ? saleNumbers({ cancelled }, detail.installments) : null
  const consumed = detail
    ? detail.appointments.filter((a) => a.status === 'done' || a.status === 'no_show').length
    : 0
  const quantity = detail?.quantity ?? sale.quantity
  const remaining = detail ? Math.max(quantity - consumed, 0) : sale.remaining
  const totalCents = detail?.totalCents ?? sale.totalCents
  const patientLabel = sale.patientId
    ? {
        id: sale.patientId,
        full_name: sale.patientName ?? '',
        preferred_name: null,
        phone_last4: null,
      }
    : null
  const canSchedule = scheduleOptions !== null && patientLabel !== null && !cancelled
  const canChange =
    !!detail?.change &&
    !!detail.professional &&
    !cancelled &&
    detail.change.professionals.length > 0

  const dispatchEdit = (formData: FormData) => {
    const owner = String(formData.get('ownerId') ?? '')
    const validUntil = String(formData.get('validUntil') ?? '')
    setEditError(null)
    setEditSaved(false)
    startTransition(async () => {
      const result = await updateSaleDetails(clinic, sale.saleId, {
        ownerId: owner === '' ? null : owner,
        validUntil: validUntil === '' ? null : validUntil,
      })
      if (result.ok) {
        setEditSaved(true)
        refresh()
      } else {
        setEditError(result.error)
      }
    })
  }

  const openNewEntry = () => {
    setEntryError(null)
    startTransition(async () => {
      const result = await getNewEntryOptions(clinic)
      if (result.ok) setSub({ kind: 'newEntry', options: result.data })
      else setEntryError(result.error)
    })
  }

  const menu: MoreMenuItem[] = [
    {
      key: 'print',
      label: t('panel.menu.print'),
      description: t('panel.menu.printHint'),
      onSelect: () => window.open(`/vendas/${sale.saleId}/imprimir`, '_blank', 'noopener'),
    },
  ]
  if (sale.patientId) {
    menu.push({
      key: 'patient',
      label: t('panel.menu.viewPatient'),
      description: t('panel.menu.viewPatientHint'),
      onSelect: () => router.push(`/pacientes/${sale.patientId}`),
    })
  }
  if (canChange) {
    menu.push({
      key: 'change',
      label: t('panel.changeProfessional'),
      description: t('panel.menu.changeProfessionalHint'),
      onSelect: () => setSub({ kind: 'change' }),
    })
  }
  if (canCancel && !cancelled) {
    menu.push({
      key: 'cancel',
      label: t('panel.cancelSale'),
      description: t('panel.menu.cancelSaleHint'),
      onSelect: () => setSub({ kind: 'cancel' }),
    })
  }

  const footer = (
    <>
      {canSchedule ? (
        <Button type="button" variant="outline" onClick={() => setSub({ kind: 'schedule' })}>
          {t('panel.schedule')}
        </Button>
      ) : null}
      {detail?.canReceive && numbers?.next ? (
        <Button
          type="button"
          onClick={() => setSub({ kind: 'entry', entryId: numbers.next!.entryId, mode: 'pay' })}
        >
          {t('panel.register', { amount: money(numbers.next.amountCents, format) })}
        </Button>
      ) : null}
    </>
  )

  return (
    <>
      <SidePanel
        open
        onClose={onClose}
        title={t('panel.title')}
        subtitle={sale.serviceName}
        cancelLabel={t('panel.close')}
        footerActions={footer}
      >
        <div className="flex flex-col gap-5" data-testid="sale-panel">
          <div className="flex items-start justify-between gap-3">
            <p className="min-w-0 text-sm break-words">
              {sale.patientName ?? t('restrictedPatient')} · {t(`status.${sale.status}`)}
            </p>
            <MoreMenu items={menu} />
          </div>

          <div className="grid grid-cols-2 gap-2" data-testid="sale-numbers">
            {showMoney ? (
              <>
                <Figure
                  testId="sale-number-open"
                  label={t('panel.numbers.open')}
                  value={numbers?.openCents != null ? money(numbers.openCents, format) : '—'}
                />
                <Figure
                  testId="sale-number-received"
                  label={t('panel.numbers.received')}
                  value={
                    numbers?.receivedCents != null ? money(numbers.receivedCents, format) : '—'
                  }
                />
                <Figure
                  testId="sale-number-total"
                  label={t('panel.numbers.total')}
                  value={totalCents !== null ? money(totalCents, format) : '—'}
                  editLabel={t('panel.numbers.editTotal')}
                  onEdit={
                    detail?.canAdjustTotal
                      ? () => setSub({ kind: 'adjust', field: 'total' })
                      : undefined
                  }
                />
              </>
            ) : null}
            <Figure
              testId="sale-number-remaining"
              label={t('panel.numbers.remaining')}
              value={t('remaining', { remaining, total: quantity })}
              editLabel={t('panel.numbers.editRemaining')}
              onEdit={
                detail?.canAdjust && detail.kind === 'package'
                  ? () => setSub({ kind: 'adjust', field: 'quantity' })
                  : undefined
              }
            />
          </div>

          {data && !data.ok ? <Alert variant="danger">{message(data.error)}</Alert> : null}
          {notice ? (
            <Alert variant="ok" role="status">
              {t(notice === 'changed' ? 'panel.professionalChanged' : 'panel.adjusted')}
            </Alert>
          ) : null}
          {entryError ? (
            <Alert variant="danger" role="alert">
              {tf.has(`errors.${entryError}` as never)
                ? tf(`errors.${entryError}` as never)
                : tf('errors.generic')}
            </Alert>
          ) : null}

          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="max-w-full flex-wrap">
              <TabsTrigger value="appointments">{t('panel.tabs.appointments')}</TabsTrigger>
              <TabsTrigger value="payments">{t('panel.tabs.payments')}</TabsTrigger>
              <TabsTrigger value="summary">{t('panel.tabs.summary')}</TabsTrigger>
              <TabsTrigger value="history">{t('panel.tabs.history')}</TabsTrigger>
            </TabsList>

            <TabsContent value="appointments" className="flex flex-col gap-2 pt-2">
              {detail && detail.appointments.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('panel.appointmentsEmpty')}</p>
              ) : null}
              {detail && detail.appointments.length > 0 ? (
                <ul className="flex flex-col gap-2 text-sm" data-testid="sale-appointments">
                  {detail.appointments.map((appointment) => (
                    <li key={appointment.id}>
                      <button
                        type="button"
                        className="flex w-full flex-wrap justify-between gap-x-4 gap-y-0.5 rounded-lg border p-2.5 text-left hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none max-desk:min-h-11"
                        onClick={() => setSub({ kind: 'appointment', id: appointment.id })}
                      >
                        <span className="break-words">{when(appointment.startsAt)}</span>
                        <span className="text-muted-foreground">
                          {appointment.serviceName} · {ta(`status.${appointment.status}`)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {canSchedule ? (
                <Button
                  type="button"
                  variant="outline"
                  className="self-start"
                  onClick={() => setSub({ kind: 'schedule' })}
                >
                  {t('panel.newAppointment')}
                </Button>
              ) : null}
            </TabsContent>

            <TabsContent value="payments" className="flex flex-col gap-2 pt-2">
              {data === null ? (
                <p className="text-sm text-muted-foreground">{t('panel.installmentsLoading')}</p>
              ) : null}
              {detail && detail.installments.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('panel.paymentsEmpty')}</p>
              ) : null}
              {detail && detail.installments.length > 0 ? (
                <ul className="flex flex-col gap-2 text-sm" data-testid="sale-payments">
                  {detail.installments.map((installment) => {
                    const content = (
                      <>
                        <span>
                          {tf('sale.installment', {
                            n: installment.n,
                            count: installment.count,
                          })}{' '}
                          · {tf(`sale.states.${installment.state}`)}
                          {installment.dueDate
                            ? ` · ${tf('sale.installmentDue', {
                                date: fullDay(installment.dueDate, format.locale),
                              })}`
                            : ''}
                        </span>
                        {showMoney && installment.amountCents !== null ? (
                          <span className="font-semibold text-ink">
                            {money(installment.amountCents, format)}
                          </span>
                        ) : null}
                      </>
                    )
                    const box =
                      'flex w-full flex-wrap justify-between gap-x-4 gap-y-0.5 rounded-lg border p-2.5 text-left'
                    return (
                      <li key={installment.entryId}>
                        {showMoney ? (
                          <button
                            type="button"
                            className={`${box} hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none max-desk:min-h-11`}
                            onClick={() =>
                              setSub({ kind: 'entry', entryId: installment.entryId, mode: 'open' })
                            }
                          >
                            {content}
                          </button>
                        ) : (
                          <div className={box}>{content}</div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              ) : null}
              {detail?.canCreateEntry && patientLabel ? (
                <Button
                  type="button"
                  variant="outline"
                  className="self-start"
                  disabled={pending}
                  onClick={openNewEntry}
                >
                  {t('panel.newEntry')}
                </Button>
              ) : null}
            </TabsContent>

            <TabsContent value="summary" className="flex flex-col gap-5 pt-2">
              <dl className="flex flex-col gap-2 text-sm">
                <Row
                  label={t('panel.patient')}
                  value={sale.patientName ?? t('restrictedPatient')}
                />
                <Row label={t('panel.service')} value={sale.serviceName} />
                <Row label={t('panel.kind')} value={ts(`panel.kinds.${sale.kind}`)} />
                <Row label={t('panel.quantity')} value={String(quantity)} />
                <Row
                  label={t('panel.remaining')}
                  value={t('remaining', { remaining, total: quantity })}
                />
                {showMoney && detail?.fullPriceCents != null ? (
                  <Row label={t('panel.fullPrice')} value={money(detail.fullPriceCents, format)} />
                ) : null}
                {showMoney && detail?.discountCents != null && detail.discountCents > 0 ? (
                  <Row label={t('panel.discount')} value={money(detail.discountCents, format)} />
                ) : null}
                {showMoney && totalCents !== null ? (
                  <Row label={t('panel.total')} value={money(totalCents, format)} />
                ) : null}
                {showMoney && numbers?.openCents != null ? (
                  <Row label={t('panel.open')} value={money(numbers.openCents, format)} />
                ) : null}
                {detail ? (
                  <Row
                    label={t('panel.paymentMode')}
                    value={ts(`panel.modes.${detail.paymentMode}`)}
                  />
                ) : null}
                {detail?.paymentMethodName ? (
                  <Row label={t('panel.paymentMethod')} value={detail.paymentMethodName} />
                ) : null}
                <Row label={t('panel.soldOn')} value={fullDay(sale.soldOn, format.locale)} />
                <Row label={t('panel.owner')} value={sale.ownerName ?? t('panel.noOwner')} />
                {detail?.professional ? (
                  <Row label={t('panel.professional')} value={detail.professional.name} />
                ) : null}
                {sale.kind === 'package' ? (
                  <Row
                    label={t('panel.validity')}
                    value={
                      data === null
                        ? t('panel.validityLoading')
                        : detail?.validUntil
                          ? fullDay(detail.validUntil, format.locale)
                          : t('panel.noValidity')
                    }
                  />
                ) : (
                  <Row
                    label={t('panel.planEnd')}
                    value={
                      data === null
                        ? t('panel.validityLoading')
                        : detail?.periodEnd
                          ? fullDay(detail.periodEnd, format.locale)
                          : t('panel.noValidity')
                    }
                  />
                )}
                <Row label={t('table.status')} value={t(`status.${sale.status}`)} />
              </dl>

              {canEdit && !cancelled && detail ? (
                <section
                  aria-label={t('panel.editTitle')}
                  className="flex flex-col gap-2 border-t pt-4"
                >
                  <h3 className="text-xs font-bold text-muted-foreground uppercase">
                    {t('panel.editTitle')}
                  </h3>
                  {editError ? (
                    <Alert variant="danger" role="alert">
                      {message(editError)}
                    </Alert>
                  ) : null}
                  {editSaved ? (
                    <Alert variant="ok" role="status">
                      {t('panel.saved')}
                    </Alert>
                  ) : null}
                  <form
                    id="sale-edit-form"
                    action={dispatchEdit}
                    onSubmit={keepValues(dispatchEdit)}
                    className="flex flex-col gap-3"
                  >
                    <label className="flex flex-col gap-1.5 text-sm font-semibold">
                      {t('panel.ownerField')}
                      <NativeSelect name="ownerId" defaultValue={detail.ownerUserId ?? ''}>
                        <NativeSelectOption value="">{t('panel.noOwner')}</NativeSelectOption>
                        {detail.members.map((member) => (
                          <NativeSelectOption key={member.id} value={member.id}>
                            {member.name}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    </label>
                    {detail.kind === 'package' ? (
                      <label className="flex flex-col gap-1.5 text-sm font-semibold">
                        {t('panel.validityField')}
                        <Input
                          type="date"
                          name="validUntil"
                          defaultValue={detail.validUntil ?? ''}
                          min={sale.soldOn}
                        />
                      </label>
                    ) : null}
                    <Button type="submit" disabled={pending}>
                      {t('panel.save')}
                    </Button>
                  </form>
                </section>
              ) : null}
            </TabsContent>

            <TabsContent value="history" className="flex flex-col gap-2 pt-2">
              {detail && detail.adjustments.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('panel.historyEmpty')}</p>
              ) : null}
              {detail && detail.adjustments.length > 0 ? (
                <ul className="flex flex-col gap-2 text-sm" data-testid="sale-adjustments">
                  {detail.adjustments.map((a) => (
                    <li key={a.id} className="flex flex-col gap-0.5 rounded-lg border p-2.5">
                      <span className="text-xs text-muted-foreground">
                        {when(a.at)} · {a.actorName ?? t('panel.unknownPerson')}
                      </span>
                      {a.fromProfessional !== a.toProfessional ? (
                        <span className="break-words">
                          {t('panel.adjustmentProfessional', {
                            from: a.fromProfessional ?? '—',
                            to: a.toProfessional ?? '—',
                          })}
                        </span>
                      ) : null}
                      {a.fromQuantity !== null &&
                      a.toQuantity !== null &&
                      a.fromQuantity !== a.toQuantity ? (
                        <span>
                          {t('panel.adjustmentQuantity', {
                            from: a.fromQuantity,
                            to: a.toQuantity,
                          })}
                        </span>
                      ) : null}
                      {showMoney &&
                      a.fromTotalCents !== null &&
                      a.toTotalCents !== null &&
                      a.fromTotalCents !== a.toTotalCents ? (
                        <span>
                          {t('panel.adjustmentTotal', {
                            from: money(a.fromTotalCents, format),
                            to: money(a.toTotalCents, format),
                          })}
                        </span>
                      ) : null}
                      <span className="break-words text-muted-foreground">{a.reason}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </TabsContent>
          </Tabs>
        </div>
      </SidePanel>

      {sub?.kind === 'adjust' && detail ? (
        <AdjustSaleDialog
          saleId={sale.saleId}
          updatedAt={detail.updatedAt}
          field={sub.field}
          totalCents={totalCents}
          receivedCents={numbers?.receivedCents ?? null}
          quantity={quantity}
          minQuantity={detail.usedOrScheduled}
          format={format}
          onClose={() => setSub(null)}
          onSaved={() => {
            setSub(null)
            setNotice('adjusted')
            setTab('history')
            refresh()
          }}
        />
      ) : null}

      {sub?.kind === 'change' && detail?.change && detail.professional ? (
        <ChangeProfessionalDialog
          saleId={sale.saleId}
          updatedAt={detail.updatedAt}
          currentName={detail.professional.name}
          change={detail.change}
          futureCount={detail.change.futureScheduled}
          openCents={showMoney ? (numbers?.openCents ?? sale.openCents) : null}
          format={format}
          onClose={() => setSub(null)}
          onChanged={() => {
            setSub(null)
            setNotice('changed')
            refresh()
          }}
        />
      ) : null}

      {sub?.kind === 'cancel' ? (
        <CancelSaleDialog
          saleId={sale.saleId}
          serviceName={sale.serviceName}
          onClose={() => setSub(null)}
          onCancelled={onCancelled}
        />
      ) : null}

      {sub?.kind === 'entry' ? (
        <EntryLauncher entryId={sub.entryId} mode={sub.mode} onClose={closeSub} />
      ) : null}

      {sub?.kind === 'newEntry' && patientLabel ? (
        <EntryPanel
          kind="income"
          entry={null}
          categories={sub.options.categories}
          methods={sub.options.methods}
          today={sub.options.today}
          money={sub.options.money as Money}
          canManageCategories={false}
          canPickPatient={false}
          forSale={{
            saleId: sale.saleId,
            patientId: patientLabel.id,
            patientName: patientLabel.full_name,
            description: sale.serviceName,
          }}
          onClose={closeSub}
        />
      ) : null}

      {sub?.kind === 'appointment' ? (
        <AppointmentPanel appointmentId={sub.id} onClose={closeSub} />
      ) : null}

      {sub?.kind === 'schedule' && scheduleOptions && patientLabel && detail ? (
        <SchedulePanel
          options={scheduleOptions}
          prefill={{
            patient: patientLabel,
            serviceId: detail.serviceId,
            saleId: sale.saleId,
            professionalId: detail.professional?.id,
          }}
          onClose={closeSub}
          onCreated={refresh}
        />
      ) : null}
    </>
  )
}
