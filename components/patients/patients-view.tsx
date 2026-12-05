'use client'
// Lista simples de pacientes (nome, telefone, situação e busca) e o botão "Novo paciente".
import { Plus, Search, Users } from 'lucide-react'
import Form from 'next/form'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { SchedulePanel } from '@/components/agenda/schedule-panel'
import { EmptyState } from '@/components/layout/EmptyState'
import { RowMenu } from '@/components/layout/RowMenu'
import { NewSalePanel } from '@/components/sales/new-sale-panel'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { PageHeader } from '@/components/layout/PageHeader'
import { MemberAvatar } from '@/components/settings/team/MemberAvatar'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { ScheduleOptions } from '@/lib/agenda/schedule-options'
import type { CountryCode } from '@/lib/country'
import type { Insurance, LeadChannel } from '@/lib/patients/schema'
import type { SaleOptions } from '@/lib/sales/read'
import { PatientForm } from './patient-form'

export type PatientListRow = {
  id: string
  name: string
  phone: string | null
  email: string | null
  status: 'active' | 'inactive'
  responsibleName: string | null
}

export function PatientsView({
  patients,
  total,
  query,
  canCreate,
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
  canCreate: boolean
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
  const hasRowMenu = saleOptions !== null || scheduleOptions !== null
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

  return (
    <>
      <PageHeader
        breadcrumb={t('breadcrumb')}
        title={t('title')}
        subtitle={t('subtitle')}
        actions={newButton}
      />

      {total === 0 && !query ? (
        <EmptyState
          title={t('empty.title')}
          description={canCreate ? t('empty.description') : undefined}
          icon={<Users />}
          action={
            canCreate ? (
              <Button type="button" onClick={() => setCreating(true)}>
                {t('new')}
              </Button>
            ) : null
          }
        />
      ) : (
        <Card className="gap-0 py-0 max-tab:py-0">
          <Form
            action="/pacientes"
            role="search"
            className="flex flex-wrap items-center gap-2.5 border-b px-[18px] py-4 max-tab:px-3.5"
          >
            <div className="relative min-w-0 flex-1 basis-56 max-tab:basis-full">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                key={query}
                type="search"
                name="q"
                defaultValue={query}
                maxLength={120}
                aria-label={t('search.label')}
                placeholder={t('search.placeholder')}
                className="pl-9"
              />
            </div>
            <Button type="submit" variant="outline">
              {t('search.submit')}
            </Button>
            {query ? (
              <Button asChild variant="link" className="max-desk:min-h-11">
                <Link href="/pacientes">{t('search.clear')}</Link>
              </Button>
            ) : null}
          </Form>

          {patients.length === 0 ? (
            <div className="p-3.5">
              <EmptyState
                title={t('empty.noResults')}
                description={t('empty.noResultsDescription')}
                icon={<Search />}
              />
            </div>
          ) : (
            <Table className="table-cards" aria-label={t('table.label')}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('table.patient')}</TableHead>
                  <TableHead>{t('table.phone')}</TableHead>
                  <TableHead>{t('table.status')}</TableHead>
                  {hasRowMenu ? (
                    <TableHead>
                      <span className="sr-only">{t('table.actions')}</span>
                    </TableHead>
                  ) : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {patients.map((p) => (
                  <TableRow key={p.id} data-testid="patient-row">
                    <TableCell data-label={t('table.patient')} className="whitespace-normal">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <MemberAvatar name={p.name} className="max-tab:hidden" />
                        <div className="min-w-0">
                          <p className="font-bold break-words text-ink">{p.name}</p>
                          {p.email ? (
                            <p className="text-xs break-all text-muted-foreground">{p.email}</p>
                          ) : null}
                          {p.responsibleName ? (
                            <p
                              className="text-xs break-words text-muted-foreground"
                              data-testid="patient-responsible"
                            >
                              {t('dependentOf', { name: p.responsibleName })}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell data-label={t('table.phone')}>
                      <span>{p.phone ?? t('noPhone')}</span>
                    </TableCell>
                    <TableCell data-label={t('table.status')}>
                      <Badge variant={p.status === 'active' ? 'ok' : 'neutral'}>
                        {t(`status.${p.status}`)}
                      </Badge>
                    </TableCell>
                    {hasRowMenu ? (
                      <TableCell className="text-right">
                        <RowMenu
                          label={t('rowMenu', { name: p.name })}
                          testId="patient-menu"
                          open={menu === p.id}
                          onOpenChange={(open) => setMenu(open ? p.id : null)}
                        >
                          {scheduleOptions ? (
                            <DropdownMenuItem
                              onSelect={() => {
                                setScheduled(false)
                                setScheduling(p)
                              }}
                            >
                              {t('schedule')}
                            </DropdownMenuItem>
                          ) : null}
                          {saleOptions ? (
                            <DropdownMenuItem onSelect={() => setSelling(p)}>
                              {t('newSale')}
                            </DropdownMenuItem>
                          ) : null}
                        </RowMenu>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <p
            className="border-t px-[18px] py-3.5 text-xs text-muted-foreground max-tab:px-3.5"
            data-testid="patients-count"
          >
            {t('count', { shown: patients.length, total })}
          </p>
        </Card>
      )}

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
        />
      ) : null}
    </>
  )
}
