'use client'
// O painel do atendimento (doc 12 §29b e §46): o que está marcado, a cobrança e o que se faz com
// ele. Lê o atendimento ao abrir e de novo depois de cada mudança. Os botões só mostram o que o
// perfil pode: o servidor e o banco conferem tudo de novo.
import { PencilIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useCallback, useEffect, useState } from 'react'
import { EntryPanel } from '@/components/finance/entry-panel'
import { MarkPaidPanel } from '@/components/finance/mark-paid-panel'
import { ReopenDialog } from '@/components/finance/reopen-dialog'
import { SaleSummaryPanel } from '@/components/finance/sale-summary-panel'
import { money } from '@/components/finance/shared'
import { MoreMenu, type MoreMenuItem } from '@/components/layout/MoreMenu'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { getAppointmentDetail } from '@/lib/agenda/panel-actions'
import { priceChangeLine } from '@/lib/agenda/changed-price'
import type { AppointmentDetail } from '@/lib/agenda/detail'
import { formatInstant } from '@/lib/dates'
import { waChatLink } from '@/lib/finance/wa-link'
import { useNowIso } from '../use-now'
import { ActionsTab } from './actions-tab'
import { DeleteDialog, OwnerDialog } from './dialogs'
import { EditPanel } from './edit-panel'
import { FinanceTab } from './finance-tab'
import { FollowingDialog } from './following-dialog'
import { PackagePanel } from './package-panel'
import { dayText, endTime, usePanelError } from './shared'

export type Open =
  | 'edit'
  | 'pay'
  | 'entry'
  | 'reopen'
  | 'sale'
  | 'package'
  | 'owner'
  | 'delete'
  | 'followCancel'
  | 'followShift'

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-2 max-tab:grid-cols-1 max-tab:gap-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-ink">{children}</dd>
    </div>
  )
}

export function AppointmentPanel({
  appointmentId,
  onClose,
}: {
  appointmentId: string
  onClose: () => void
}) {
  const t = useTranslations('agenda.panel')
  const ts = useTranslations('agenda.status')
  const tc = useTranslations('agenda.charge')
  const ta = useTranslations('agenda')
  const tb = useTranslations('agenda.bulk')
  const clinic = useRenderedClinic()
  const router = useRouter()
  const errorText = usePanelError()
  const [loaded, setLoaded] = useState<{
    detail: AppointmentDetail | null
    error: string | null
  } | null>(null)
  const [version, setVersion] = useState(0)
  const [open, setOpen] = useState<Open | null>(null)
  const [tab, setTab] = useState('actions')
  const nowIso = useNowIso()
  const reload = useCallback(() => setVersion((v) => v + 1), [])
  const close = () => {
    setOpen(null)
    reload()
  }

  useEffect(() => {
    let stale = false
    const load = async () => {
      let next: { detail: AppointmentDetail | null; error: string | null }
      try {
        const result = await getAppointmentDetail(clinic, appointmentId)
        next = { detail: result.detail, error: result.error }
      } catch {
        next = { detail: null, error: 'generic' }
      }
      if (!stale) setLoaded(next)
    }
    void load()
    return () => {
      stale = true
    }
  }, [appointmentId, clinic, version])

  const detail = loaded?.detail ?? null
  if (!detail) {
    return (
      <SidePanel open onClose={onClose} title={t('title')} cancelLabel={t('close')}>
        {loaded?.error ? (
          <Alert variant="danger">{errorText(loaded.error)}</Alert>
        ) : (
          <p role="status" className="text-muted-foreground">
            {t('loading')}
          </p>
        )}
      </SidePanel>
    )
  }

  const menu: MoreMenuItem[] = []
  if (detail.can.viewPatient) {
    menu.push({
      key: 'patient',
      label: t('menu.viewPatient'),
      description: t('menu.viewPatientHint'),
      onSelect: () => router.push(`/pacientes/${detail.patient.id}`),
    })
  }
  // 1.42-i: só em marcação de pacote ou plano, Agendada e futura (o banco confere de novo).
  const inSeries =
    detail.saleId !== null &&
    (detail.chargeKind === 'package' || detail.chargeKind === 'plan') &&
    detail.status === 'scheduled' &&
    nowIso !== null &&
    detail.startsAt > nowIso
  if (inSeries && detail.can.status === 'free') {
    menu.push({
      key: 'followCancel',
      testId: 'follow-cancel',
      label: tb('followingCancel'),
      description: tb('followingCancelHint'),
      onSelect: () => setOpen('followCancel'),
    })
  }
  if (inSeries && detail.can.edit) {
    menu.push({
      key: 'followShift',
      testId: 'follow-shift',
      label: tb('followingShift'),
      description: tb('followingShiftHint'),
      onSelect: () => setOpen('followShift'),
    })
  }
  if (detail.can.delete) {
    menu.push({
      key: 'delete',
      label: t('menu.delete'),
      description: t('menu.deleteHint'),
      onSelect: () => setOpen('delete'),
    })
  }

  const when = t('when', {
    day: dayText(detail),
    start: detail.time,
    end: endTime(detail),
    minutes: detail.durationMin,
  })
  const phone = detail.patient.phone
  const chargeText = detail.session
    ? tc('packageSession', { number: detail.session.number, total: detail.session.total })
    : tc(detail.chargeKind)
  // 1.32-I: preço fora da tabela, só para quem vê valores.
  const priceChanged = priceChangeLine(
    detail.priceChange,
    detail.seeMoney,
    detail.timezone,
    detail.money.locale,
    ta,
  )

  return (
    <>
      <SidePanel
        open
        onClose={onClose}
        title={detail.patient.name}
        subtitle={when}
        cancelLabel={t('close')}
        actionLabel={detail.can.edit && detail.editOptions ? t('edit') : undefined}
        onAction={() => setOpen('edit')}
      >
        <div className="flex min-w-0 flex-col gap-4" data-testid="appointment-panel">
          <div className="flex items-center justify-between gap-2">
            <Badge data-testid="appointment-status">
              {ts(detail.lateCancel ? 'late_cancelled' : detail.status)}
            </Badge>
            <MoreMenu items={menu} testId="appointment-more-actions" />
          </div>

          <dl className="flex flex-col gap-2 text-sm">
            <Row label={t('phone')}>
              {phone ? (
                <span className="flex flex-wrap items-center gap-2">
                  {phone}
                  <Button asChild variant="link" className="h-auto p-0 max-desk:min-h-11">
                    <a href={waChatLink(phone)} target="_blank" rel="noopener noreferrer">
                      {t('whatsapp')}
                    </a>
                  </Button>
                </span>
              ) : (
                t('noPhone')
              )}
            </Row>
            <Row label={t('professional')}>{detail.professional.name}</Row>
            <Row label={t('service')}>{detail.service.name}</Row>
            <Row label={t('room')}>{detail.room?.name ?? t('noRoom')}</Row>
            <Row label={t('charge')}>
              <span data-testid="appointment-charge" className="flex flex-wrap items-center gap-2">
                {detail.chargeKind === 'pending' ? (
                  <Badge variant="warn">{chargeText}</Badge>
                ) : null}
                <span>
                  {[
                    detail.chargeKind === 'pending' ? null : chargeText,
                    detail.priceCents !== null ? money(detail.priceCents, detail.money) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                {detail.chargeStatus ? <Badge>{t(detail.chargeStatus)}</Badge> : null}
              </span>
              {priceChanged ? (
                <span
                  className="mt-1 block text-xs break-words text-muted-foreground"
                  data-testid="appointment-price-changed"
                >
                  {priceChanged}
                </span>
              ) : null}
            </Row>
            <Row label={t('owner')}>
              <span className="flex items-center gap-2">
                <span className="min-w-0 break-words">
                  {detail.salesOwner?.name ?? t('noOwner')}
                </span>
                {detail.can.edit ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={t('assignOwner')}
                    title={t('assignOwner')}
                    onClick={() => setOpen('owner')}
                  >
                    <PencilIcon aria-hidden="true" />
                  </Button>
                ) : null}
              </span>
            </Row>
            {detail.bookedBy ? (
              <Row label={t('bookedBy')}>
                <span data-testid="appointment-booked-by">
                  {`${detail.bookedBy.byName} · ${formatInstant(detail.bookedBy.at, detail.money.locale, detail.timezone, 'dateTime')}`}
                </span>
              </Row>
            ) : null}
            {detail.notes ? <Row label={t('notes')}>{detail.notes}</Row> : null}
          </dl>

          <Tabs value={tab} onValueChange={setTab}>
            <TabsList>
              <TabsTrigger value="actions">{t('tabs.actions')}</TabsTrigger>
              <TabsTrigger value="finance">{t('tabs.finance')}</TabsTrigger>
            </TabsList>
            <TabsContent value="actions">
              <ActionsTab detail={detail} onOpen={setOpen} onChanged={reload} />
            </TabsContent>
            <TabsContent value="finance">
              <FinanceTab detail={detail} onOpen={setOpen} />
            </TabsContent>
          </Tabs>
        </div>
      </SidePanel>

      {open === 'edit' && detail.editOptions ? (
        <EditPanel detail={detail} options={detail.editOptions} onClose={close} />
      ) : null}
      {open === 'pay' && detail.entry && detail.finance ? (
        <MarkPaidPanel
          entry={detail.entry}
          methods={detail.finance.methods}
          today={detail.today}
          money={detail.money}
          onClose={close}
        />
      ) : null}
      {open === 'entry' && detail.entry && detail.finance ? (
        <EntryPanel
          kind="income"
          entry={detail.entry}
          categories={detail.finance.categories}
          methods={detail.finance.methods}
          today={detail.today}
          money={detail.money}
          canManageCategories={detail.can.receive}
          // O lançamento do atendimento é do paciente dele: não se troca por aqui.
          canPickPatient={false}
          onClose={close}
        />
      ) : null}
      {open === 'reopen' && detail.entry ? (
        <ReopenDialog entry={detail.entry} money={detail.money} onClose={close} />
      ) : null}
      {open === 'sale' && detail.saleId ? (
        <SaleSummaryPanel saleId={detail.saleId} money={detail.money} onClose={close} />
      ) : null}
      {open === 'package' ? <PackagePanel detail={detail} onClose={close} /> : null}
      {open === 'owner' ? <OwnerDialog detail={detail} onClose={close} /> : null}
      {open === 'followCancel' || open === 'followShift' ? (
        <FollowingDialog
          detail={detail}
          mode={open === 'followCancel' ? 'cancel' : 'shift'}
          onClose={() => setOpen(null)}
          onDone={close}
        />
      ) : null}
      {open === 'delete' ? (
        <DeleteDialog detail={detail} onClose={close} onDeleted={onClose} />
      ) : null}
    </>
  )
}
