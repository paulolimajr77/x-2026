'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { archivePatient, revealPatientTaxId } from '@/lib/patients/actions'
import { Button } from '@/components/ui/button'
import { Alert } from '@/components/ui/alert'

type Patient = {
  id: string
  name: string
  preferredName: string | null
  phone: string | null
  email: string | null
  status: 'active' | 'inactive'
  birthDate: string | null
  notes: string | null
  age: number | null
  updatedAt: string
}

type Summary = Record<string, unknown>

type Props = {
  orgId: string
  patient: Patient
  summary: Summary
  appointments: { id: string; starts_at: string; status: string; service: { name: string } | null; professional: { full_name: string } | null }[]
  sales: { id: string; sold_on: string; total_cents: number; status: string; service: { name: string } | null; professional: { full_name: string } | null }[]
  finance: { id: string; kind: string; description: string; amount_cents: number; due_date: string; status: string }[]
  allowedTabs: ('appointments' | 'finance' | 'sales')[]
  state: { tab: 'appointments' | 'finance' | 'sales'; order: 'asc' | 'desc'; page: number }
  permissions: {
    canEdit: boolean
    canArchive: boolean
    canAppointments: boolean
    canFinance: boolean
    canSalesView: boolean
    canPackages: boolean
  }
  country: string
  timezone: string
}

export function PatientRecordView({
  orgId,
  patient,
  summary,
  appointments,
  sales,
  finance,
  allowedTabs,
  state,
  permissions,
  country,
}: Props) {
  const t = useTranslations('patients.record')
  const router = useRouter()
  const [revealed, setRevealed] = useState<string | null>(null)
  const [revealError, setRevealError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const [showArchive, setShowArchive] = useState(false)

  async function onReveal() {
    setRevealError(null)
    const res = await revealPatientTaxId(orgId, patient.id)
    if (res.ok) setRevealed(res.value)
    else setRevealError(res.error)
  }

  function onArchive() {
    startTransition(async () => {
      const res = await archivePatient(orgId, patient.id, patient.updatedAt)
      if (res.ok) router.push('/pacientes')
      else setRevealError(res.error)
    })
  }

  const nextAppt = summary.next_appointment as { starts_at: string; service: string | null } | null | undefined
  const lastVisit = summary.last_visit as string | null | undefined
  const salesSummary = (summary.sales ?? []) as { service: string; remaining: number }[]
  const openCents = (summary.finance_open_cents ?? 0) as number
  const overdueCents = (summary.finance_overdue_cents ?? 0) as number

  const tabs = allowedTabs.length ? allowedTabs : []

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink">{patient.name}</h1>
          {patient.preferredName ? (
            <p className="text-sm text-muted-foreground">{patient.preferredName}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {permissions.canEdit ? (
            <Button asChild variant="outline">
              <Link href={`/pacientes/${patient.id}/editar`}>{t('edit')}</Link>
            </Button>
          ) : null}
          {permissions.canEdit ? (
            <Button
              variant="outline"
              onClick={async () => {
                // toggle status via server action
                const { setPatientStatus } = await import('@/lib/patients/actions')
                await setPatientStatus(orgId, patient.id, patient.status === 'active' ? 'inactive' : 'active', patient.updatedAt)
                router.refresh()
              }}
            >
              {patient.status === 'active' ? t('inactivate') : t('activate')}
            </Button>
          ) : null}
          {permissions.canArchive ? (
            <Button variant="destructive" onClick={() => setShowArchive(true)}>
              {t('archive')}
            </Button>
          ) : null}
        </div>
      </header>

      {revealError ? <Alert variant="danger">{revealError}</Alert> : null}

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="record-cards">
        <div className="rounded-md border p-3">
          <p className="text-xs text-muted-foreground">{t('cardNextAppointment')}</p>
          <p className="font-medium">
            {nextAppt ? new Date(nextAppt.starts_at).toLocaleString() : t('none')}
          </p>
          {nextAppt?.service ? <p className="text-xs">{nextAppt.service}</p> : null}
        </div>
        {permissions.canPackages ? (
          <div className="rounded-md border p-3">
            <p className="text-xs text-muted-foreground">{t('cardRemainingSessions')}</p>
            <p className="font-medium">
              {salesSummary.reduce((a, s) => a + (s.remaining ?? 0), 0)}
            </p>
            <Link href={`/pacientes/${patient.id}?aba=...`} className="text-xs underline">
              {t('viewPackages', { count: salesSummary.length })}
            </Link>
          </div>
        ) : null}
        <div className="rounded-md border p-3">
          <p className="text-xs text-muted-foreground">{t('cardLastVisit')}</p>
          <p className="font-medium">
            {lastVisit ? new Date(lastVisit).toLocaleDateString() : t('none')}
          </p>
        </div>
        {permissions.canFinance ? (
          <div className="rounded-md border p-3">
            <p className="text-xs text-muted-foreground">{t('cardFinance')}</p>
            <p className="font-medium">
              {t('financeOpen', { value: openCents })} · {t('financeOverdue', { value: overdueCents })}
            </p>
          </div>
        ) : null}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t('dataBand')}</h2>
        <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted-foreground">{t('phone')}</dt>
            <dd>{patient.phone ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">{t('email')}</dt>
            <dd>{patient.email ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">{t('birthDate')}</dt>
            <dd>
              {patient.birthDate ?? '—'}
              {patient.age !== null ? ` (${patient.age})` : ''}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">{t('taxId')}</dt>
            <dd>
              {revealed ? (
                revealed
              ) : (
                <button type="button" className="underline" onClick={onReveal} disabled={pending}>
                  {t('revealTaxId')}
                </button>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">{t('status')}</dt>
            <dd>{patient.status}</dd>
          </div>
        </dl>
        {patient.notes ? <p className="text-sm">{patient.notes}</p> : null}
      </section>

      {tabs.length > 0 ? (
        <nav className="flex gap-2 border-b" aria-label={t('tabs')}>
          {tabs.map((tab) => (
            <Link
              key={tab}
              href={`/pacientes/${patient.id}?aba=${tab}`}
              aria-current={state.tab === tab ? 'page' : undefined}
              className={state.tab === tab ? 'border-b-2 border-primary px-2 py-1' : 'px-2 py-1'}
            >
              {t(`tab${tab.charAt(0).toUpperCase()}${tab.slice(1)}`)}
            </Link>
          ))}
        </nav>
      ) : null}

      <section>
        {state.tab === 'appointments' && permissions.canAppointments ? (
          <ul className="flex flex-col gap-2">
            {appointments.map((a) => (
              <li key={a.id} className="rounded border p-2">
                {new Date(a.starts_at).toLocaleString()} · {a.service?.name} · {a.professional?.full_name} · {a.status}
              </li>
            ))}
            {appointments.length === 0 ? <p>{t('empty')}</p> : null}
          </ul>
        ) : null}
        {state.tab === 'finance' && permissions.canFinance ? (
          <ul className="flex flex-col gap-2">
            {finance.map((f) => (
              <li key={f.id} className="rounded border p-2">
                {f.due_date} · {f.description} · {f.amount_cents} · {f.status}
              </li>
            ))}
            {finance.length === 0 ? <p>{t('empty')}</p> : null}
          </ul>
        ) : null}
        {state.tab === 'sales' && permissions.canSalesView ? (
          <ul className="flex flex-col gap-2">
            {sales.map((s) => (
              <li key={s.id} className="rounded border p-2">
                {s.sold_on} · {s.service?.name} · {s.professional?.full_name} · {s.total_cents} · {s.status}
              </li>
            ))}
            {sales.length === 0 ? <p>{t('empty')}</p> : null}
          </ul>
        ) : null}
      </section>

      {showArchive ? (
        <div className="fixed inset-0 flex items-center justify-center bg-black/40">
          <div className="rounded-md bg-background p-4">
            <p>{t('archiveConfirm')}</p>
            <div className="mt-3 flex gap-2">
              <Button onClick={onArchive} disabled={pending}>
                {t('archive')}
              </Button>
              <Button variant="outline" onClick={() => setShowArchive(false)}>
                {t('cancel')}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
