'use client'
// Painel lateral da venda (abre pela linha da lista). Mostra os dados, as cobranças (o mesmo
// resumo do Financeiro), os atendimentos da venda e, para quem pode, a edição de responsável e
// validade e o cancelamento com confirmação. O paciente segue o que a lista já escondeu: nome
// nulo vira "Paciente restrito".
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useState, useTransition } from 'react'
import { keepValues } from '@/components/forms/keep-values'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Input } from '@/components/ui/input'
import { fullDay, money, type Money } from '@/components/finance/shared'
import { getSaleSummary, type SaleSummaryResult } from '@/lib/finance/actions'
import { getSalePanelData, updateSaleDetails, type SalePanelResult } from '@/lib/sales/list-actions'
import { CancelSaleDialog } from './cancel-sale-dialog'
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

const FINANCE_ERROR_KEYS: Record<
  string,
  | 'errors.clinicChanged'
  | 'errors.forbidden'
  | 'errors.generic'
  | 'errors.notFound'
  | 'errors.invalidReference'
> = {
  clinicChanged: 'errors.clinicChanged',
  forbidden: 'errors.forbidden',
  generic: 'errors.generic',
  notFound: 'errors.notFound',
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

export function SalePanel({
  sale,
  timezone,
  showMoney,
  format,
  canEdit,
  canCancel,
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
  onClose: () => void
  onSaved: () => void
  onCancelled: () => void
}) {
  const t = useTranslations('sales.list')
  const ts = useTranslations('sales')
  const ta = useTranslations('agenda')
  const tf = useTranslations('finance')
  const locale = useLocale()
  const clinic = useRenderedClinic()
  const [summary, setSummary] = useState<SaleSummaryResult | null>(null)
  const [data, setData] = useState<SalePanelResult | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [editSaved, setEditSaved] = useState(false)
  const [pending, startTransition] = useTransition()

  useEffect(() => {
    let current = true
    void getSaleSummary(clinic, sale.saleId).then((next) => {
      if (current) setSummary(next)
    })
    void getSalePanelData(clinic, sale.saleId).then((next) => {
      if (current) setData(next)
    })
    return () => {
      current = false
    }
  }, [clinic, sale.saleId])

  const message = (code: string) => {
    const key = ERROR_KEYS[code]
    return key ? ts(key) : ts('errors.generic')
  }
  const financeMessage = (code: string) => {
    const key = FINANCE_ERROR_KEYS[code]
    return key ? tf(key) : tf('errors.generic')
  }

  const detail = data?.ok ? data.data : null
  const cancelled = sale.status === 'cancelled' || detail?.cancelled === true
  const when = (instant: string) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: timezone,
    }).format(new Date(instant))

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
        onSaved()
      } else {
        setEditError(result.error)
      }
    })
  }

  return (
    <>
      <SidePanel
        open
        onClose={onClose}
        title={t('panel.title')}
        subtitle={sale.serviceName}
        cancelLabel={t('panel.close')}
      >
        <div className="flex flex-col gap-5" data-testid="sale-panel">
          <dl className="flex flex-col gap-2 text-sm">
            <Row label={t('panel.patient')} value={sale.patientName ?? t('restrictedPatient')} />
            <Row label={t('panel.service')} value={sale.serviceName} />
            <Row label={t('panel.kind')} value={ts(`panel.kinds.${sale.kind}`)} />
            <Row label={t('panel.quantity')} value={String(sale.quantity)} />
            <Row
              label={t('panel.remaining')}
              value={t('remaining', { remaining: sale.remaining, total: sale.quantity })}
            />
            {showMoney && sale.totalCents !== null ? (
              <Row label={t('panel.total')} value={money(sale.totalCents, format)} />
            ) : null}
            {showMoney && sale.openCents !== null ? (
              <Row label={t('panel.open')} value={money(sale.openCents, format)} />
            ) : null}
            <Row label={t('panel.soldOn')} value={fullDay(sale.soldOn, format.locale)} />
            <Row label={t('panel.owner')} value={sale.ownerName ?? t('panel.noOwner')} />
            {sale.kind === 'package' ? (
              <Row
                label={t('panel.validity')}
                value={
                  detail?.validUntil
                    ? fullDay(detail.validUntil, format.locale)
                    : t('panel.noValidity')
                }
              />
            ) : (
              <Row
                label={t('panel.planEnd')}
                value={
                  detail?.periodEnd
                    ? fullDay(detail.periodEnd, format.locale)
                    : t('panel.noValidity')
                }
              />
            )}
            <Row label={t('table.status')} value={t(`status.${sale.status}`)} />
          </dl>

          <section aria-label={t('panel.installmentsTitle')} className="flex flex-col gap-2">
            <h3 className="text-xs font-bold text-muted-foreground uppercase">
              {t('panel.installmentsTitle')}
            </h3>
            {summary === null ? (
              <p className="text-sm text-muted-foreground">{t('panel.installmentsLoading')}</p>
            ) : null}
            {summary && !summary.ok ? (
              <Alert variant="danger">{financeMessage(summary.error)}</Alert>
            ) : null}
            {summary?.ok && summary.sale.installments.length > 0 ? (
              <ul className="flex flex-col gap-2 text-sm">
                {summary.sale.installments.map((installment, index) => (
                  <li
                    key={`${installment.n}-${index}`}
                    className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 rounded-lg border p-2.5"
                  >
                    <span>
                      {tf('sale.installment', {
                        n: installment.n,
                        count: installment.count,
                      })}{' '}
                      · {tf(`sale.states.${installment.state}`)}
                      {installment.due_date
                        ? ` · ${tf('sale.installmentDue', {
                            date: fullDay(installment.due_date, format.locale),
                          })}`
                        : ''}
                    </span>
                    {installment.amount_cents !== undefined ? (
                      <span className="font-semibold text-ink">
                        {money(installment.amount_cents, format)}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          <section aria-label={t('panel.appointmentsTitle')} className="flex flex-col gap-2">
            <h3 className="text-xs font-bold text-muted-foreground uppercase">
              {t('panel.appointmentsTitle')}
            </h3>
            {detail && detail.appointments.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('panel.appointmentsEmpty')}</p>
            ) : null}
            {detail && detail.appointments.length > 0 ? (
              <ul className="flex flex-col gap-2 text-sm">
                {detail.appointments.map((appointment) => (
                  <li
                    key={appointment.id}
                    className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 rounded-lg border p-2.5"
                  >
                    <span className="break-words">{when(appointment.startsAt)}</span>
                    <span className="text-muted-foreground">
                      {appointment.serviceName} · {ta(`status.${appointment.status}`)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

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

          {canCancel && !cancelled ? (
            <Button type="button" variant="outline" onClick={() => setConfirming(true)}>
              {t('panel.cancelSale')}
            </Button>
          ) : null}
        </div>
      </SidePanel>

      {confirming ? (
        <CancelSaleDialog
          saleId={sale.saleId}
          serviceName={sale.serviceName}
          onClose={() => setConfirming(false)}
          onCancelled={onCancelled}
        />
      ) : null}
    </>
  )
}
