'use client'
// Lista completa de pacientes: indicadores, busca e filtros, tabela com pacote ou plano e última
// visita, paginação e os painéis de sempre ("Novo paciente", "Agendar", "Nova venda").
import { Plus, Search, Users } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { SchedulePanel } from '@/components/agenda/schedule-panel'
import { EmptyState } from '@/components/layout/EmptyState'
import { MoreMenu } from '@/components/layout/MoreMenu'
import { PageHeader } from '@/components/layout/PageHeader'
import { NewSalePanel } from '@/components/sales/new-sale-panel'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import type { ScheduleOptions } from '@/lib/agenda/schedule-options'
import type { CountryCode } from '@/lib/country'
import { listHref, PATIENT_PAGE_SIZE, type PatientFilter } from '@/lib/patients/list'
import type { Insurance, LeadChannel } from '@/lib/patients/schema'
import type { SaleOptions } from '@/lib/sales/read'
import { PatientFilters } from './filters'
import { PatientIndicators, type PatientIndicatorsData } from './indicators'
import { PatientListTable, type PatientListRow } from './list-table'
import { PatientForm } from './patient-form'
import { ReferralsDialog } from './referrals-dialog'
import { RequestDataPanel } from './request-data-panel'

export type { PatientListRow } from './list-table'

export function PatientsView({
  patients,
  total,
  query,
  filter,
  page,
  indicators,
  hasPatients,
  canCreate,
  canRequestData,
  canSeePackages,
  canManageLists,
  country,
  today,
  channels,
  insurances,
  saleOptions,
  scheduleOptions,
}: {
  patients: PatientListRow[]
  total: number
  query: string
  filter: PatientFilter
  page: number
  indicators: PatientIndicatorsData
  /** Há algum paciente visível, em qualquer filtro. */
  hasPatients: boolean
  canCreate: boolean
  /** patients.edit: pedir ao paciente que complete o cadastro. */
  canRequestData: boolean
  canSeePackages: boolean
  canManageLists: boolean
  country: CountryCode
  today: string
  channels: LeadChannel[]
  insurances: Insurance[]
  /** Nulo = quem vê a lista não registra vendas. */
  saleOptions: SaleOptions | null
  /** Nulo = quem vê a lista não agenda. */
  scheduleOptions: ScheduleOptions | null
}) {
  const t = useTranslations('patients')
  const ts = useTranslations('sales')
  const ta = useTranslations('agenda.schedule')
  const [creating, setCreating] = useState(false)
  const [selling, setSelling] = useState<PatientListRow | null>(null)
  const [menu, setMenu] = useState<string | null>(null)
  const [registered, setRegistered] = useState(false)
  const [scheduling, setScheduling] = useState<PatientListRow | null>(null)
  const [scheduled, setScheduled] = useState(false)
  const [requesting, setRequesting] = useState<{ id: string; name: string } | null>(null)
  const [referrals, setReferrals] = useState<PatientListRow | null>(null)
  const [newPatient, setNewPatient] = useState<{ id: string; name: string } | null>(null)

  const label = (p: PatientListRow) => ({
    id: p.id,
    full_name: p.name,
    preferred_name: null,
    phone_last4: null,
  })
  const newButton = canCreate ? (
    <Button type="button" onClick={() => setCreating(true)}>
      <Plus aria-hidden="true" />
      {t('new')}
    </Button>
  ) : null
  const headerMenu = [
    {
      key: 'needReturn',
      label: t('headerMenu.needReturn'),
      description: t('headerMenu.needReturnDescription'),
      href: '/pacientes/retorno',
    },
  ]

  const isEmpty = patients.length === 0
  const beyondEnd = isEmpty && page > 1
  const noPatients = !beyondEnd && !hasPatients
  // Sem busca e sem ninguém: é o filtro que está vazio, não há o que "limpar".
  const emptyFilter = !noPatients && query === ''
  const from = (page - 1) * PATIENT_PAGE_SIZE + 1
  const to = from + patients.length - 1

  return (
    <>
      <PageHeader
        breadcrumb={t('breadcrumb')}
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          <>
            {newButton}
            <MoreMenu items={headerMenu} />
          </>
        }
      />

      <PatientIndicators indicators={indicators} filter={filter} />

      <Card className="gap-0 py-0 max-tab:py-0">
        <PatientFilters q={query} filter={filter} />

        {beyondEnd ? (
          <div className="p-3.5">
            <EmptyState
              title={t('empty.pageBeyond')}
              description={t('empty.pageBeyondDescription')}
              icon={<Search />}
              action={
                <Button asChild>
                  <Link href={listHref({ q: query, filter, page: 1 })}>{t('empty.firstPage')}</Link>
                </Button>
              }
            />
          </div>
        ) : isEmpty ? (
          <div className="p-3.5">
            <EmptyState
              title={
                noPatients
                  ? t('empty.title')
                  : emptyFilter
                    ? t('empty.filtered')
                    : t('empty.noResults')
              }
              description={
                noPatients
                  ? canCreate
                    ? t('empty.description')
                    : undefined
                  : emptyFilter
                    ? t('empty.filteredDescription')
                    : t('empty.noResultsDescription')
              }
              icon={noPatients ? <Users /> : <Search />}
              action={
                noPatients && canCreate ? (
                  <Button type="button" onClick={() => setCreating(true)}>
                    {t('new')}
                  </Button>
                ) : emptyFilter && filter !== 'active' ? (
                  <Button asChild>
                    <Link href="/pacientes">{t('empty.seeActive')}</Link>
                  </Button>
                ) : null
              }
            />
          </div>
        ) : (
          <>
            <PatientListTable
              patients={patients}
              canSeePackages={canSeePackages}
              canSchedule={scheduleOptions !== null}
              canSell={saleOptions !== null}
              menu={menu}
              onMenuChange={(open, id) => setMenu(open ? id : null)}
              onSchedule={(p) => {
                setScheduled(false)
                setScheduling(p)
              }}
              onSell={(p) => setSelling(p)}
              canRequestData={canRequestData}
              onRequestData={(p) => setRequesting({ id: p.id, name: p.name })}
              onReferrals={(p) => setReferrals(p)}
            />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t px-[18px] py-3.5 max-tab:px-3.5">
              <p className="text-xs text-muted-foreground" data-testid="patients-count">
                {t('count', { from, to, total })}
              </p>
              <div className="flex gap-2">
                {page > 1 ? (
                  <Button asChild variant="outline" size="sm">
                    <Link href={listHref({ q: query, filter, page: page - 1 })} rel="prev">
                      {t('pagination.previous')}
                    </Link>
                  </Button>
                ) : null}
                {to < total ? (
                  <Button asChild variant="outline" size="sm">
                    <Link href={listHref({ q: query, filter, page: page + 1 })} rel="next">
                      {t('pagination.next')}
                    </Link>
                  </Button>
                ) : null}
              </div>
            </div>
          </>
        )}
      </Card>

      {newPatient && canRequestData ? (
        <Alert variant="ok" role="status" className="mt-4" data-testid="patient-created">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {t('intake.registered')} {newPatient.name}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRequesting(newPatient)}
            >
              {t('intake.requestNow')}
            </Button>
          </div>
        </Alert>
      ) : null}

      {requesting ? (
        <RequestDataPanel
          patientId={requesting.id}
          patientName={requesting.name}
          onClose={() => setRequesting(null)}
        />
      ) : null}

      {referrals ? (
        <ReferralsDialog
          patientId={referrals.id}
          patientName={referrals.name}
          onClose={() => setReferrals(null)}
        />
      ) : null}

      {registered ? (
        <Alert variant="ok" className="mt-4" data-testid="sale-registered">
          {ts('registered')}
        </Alert>
      ) : null}

      {selling && saleOptions ? (
        <NewSalePanel
          options={saleOptions}
          patient={label(selling)}
          onClose={() => setSelling(null)}
          onRegistered={() => setRegistered(true)}
        />
      ) : null}

      {scheduled ? (
        <Alert variant="ok" role="status" className="mt-4" data-testid="appointment-created">
          {ta('created')}
        </Alert>
      ) : null}

      {scheduling && scheduleOptions ? (
        <SchedulePanel
          options={scheduleOptions}
          prefill={{ patient: label(scheduling) }}
          onClose={() => setScheduling(null)}
          onCreated={() => setScheduled(true)}
        />
      ) : null}

      {creating ? (
        <PatientForm
          country={country}
          today={today}
          channels={channels}
          insurances={insurances}
          canManageLists={canManageLists}
          onClose={() => setCreating(false)}
          onCreated={(name, id) => {
            if (id) setNewPatient({ id, name })
          }}
        />
      ) : null}
    </>
  )
}
