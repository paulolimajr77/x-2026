'use client'
// Lista completa de pacientes: quadros, busca e pílulas, tabela (cartões no celular), paginação e
// o painel "Novo paciente". Agendar, Nova venda, Pedir dados e Indicados ficam na ficha; daqui só
// sai o "Pedir dados agora" do aviso depois do cadastro.
import { FileTextIcon, Plus, RouteIcon, Search, Users } from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { EmptyState } from '@/components/layout/EmptyState'
import { PageHeader } from '@/components/layout/PageHeader'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import type { CountryCode } from '@/lib/country'
import { listHref, PATIENT_PAGE_SIZE, type PatientFilter } from '@/lib/patients/list'
import { RETURN_PATH } from '@/lib/patients/return-queue'
import type { Insurance, LeadChannel } from '@/lib/patients/schema'
import { PatientFilters } from './filters'
import { PatientIndicators, type PatientIndicatorsData } from './indicators'
import { PatientListTable, type PatientListRow } from './list-table'
import { PatientForm } from './patient-form'
import { ActionsMenu, type ActionItem } from './record/record-actions'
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
  canImportPatients,
  country,
  today,
  channels,
  insurances,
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
  canImportPatients: boolean
  country: CountryCode
  today: string
  channels: LeadChannel[]
  insurances: Insurance[]
}) {
  const t = useTranslations('patients')
  const ts = useTranslations('shell')
  const [creating, setCreating] = useState(false)
  const [requesting, setRequesting] = useState<{ id: string; name: string } | null>(null)
  const [newPatient, setNewPatient] = useState<{ id: string; name: string } | null>(null)
  const created = useRef<HTMLDivElement>(null)

  // O aviso do cadastro fica no topo; quem cadastrou de mais abaixo é levado até ele.
  useEffect(() => {
    if (newPatient) created.current?.scrollIntoView({ block: 'nearest' })
  }, [newPatient])

  const newButton = canCreate ? (
    <Button type="button" onClick={() => setCreating(true)}>
      <Plus aria-hidden="true" />
      {t('new')}
    </Button>
  ) : null
  const headerActions: ActionItem[] = [
    {
      key: 'needReturn',
      label: t('headerMenu.needReturn'),
      description: t('headerMenu.needReturnDescription'),
      icon: <RouteIcon />,
      href: RETURN_PATH,
    },
    ...(canImportPatients
      ? [
          {
            key: 'import',
            label: t('headerMenu.import'),
            description: t('headerMenu.importDescription'),
            icon: <FileTextIcon />,
            href: '/configuracoes/importar',
          },
        ]
      : []),
  ]

  const isEmpty = patients.length === 0
  const beyondEnd = isEmpty && page > 1
  const noPatients = !beyondEnd && !hasPatients
  // Sem busca e sem ninguém: é o filtro que está vazio, não há o que "limpar".
  const emptyFilter = !noPatients && query === ''
  // Posição do último paciente da página dentro do total (para saber se há próxima).
  const to = (page - 1) * PATIENT_PAGE_SIZE + patients.length

  const pageButton = (label: string, rel: 'prev' | 'next', target: number | null) =>
    target === null ? (
      <Button type="button" variant="outline" disabled>
        {label}
      </Button>
    ) : (
      <Button asChild variant="outline">
        <Link href={listHref({ q: query, filter, page: target })} rel={rel}>
          {label}
        </Link>
      </Button>
    )

  return (
    <>
      <PageHeader
        breadcrumb={t('breadcrumb')}
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          <>
            {newButton}
            <ActionsMenu items={headerActions} title={ts('moreActions')} />
          </>
        }
      />

      {newPatient && canRequestData ? (
        <Alert
          ref={created}
          variant="ok"
          role="status"
          className="mb-[18px] scroll-mt-20"
          data-testid="patient-created"
        >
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

      <PatientIndicators indicators={indicators} filter={filter} today={today} />

      <Card className="gap-0 py-0 max-tab:py-0">
        <PatientFilters q={query} filter={filter} canRequestData={canRequestData} />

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
            <PatientListTable patients={patients} canSeePackages={canSeePackages} />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t px-[18px] py-3 max-tab:px-3.5">
              <p className="text-xs text-muted-foreground" data-testid="patients-count">
                {t('count', { shown: patients.length, total })}
              </p>
              <div className="flex gap-2.5">
                {pageButton(t('pagination.previous'), 'prev', page > 1 ? page - 1 : null)}
                {pageButton(t('pagination.next'), 'next', to < total ? page + 1 : null)}
              </div>
            </div>
          </>
        )}
      </Card>

      {requesting ? (
        <RequestDataPanel
          patientId={requesting.id}
          patientName={requesting.name}
          onClose={() => setRequesting(null)}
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
