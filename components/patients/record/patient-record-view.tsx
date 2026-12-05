'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { archivePatient, revealPatientTaxId, setPatientStatus } from '@/lib/patients/actions'
import type { PatientRecordTab } from '@/lib/patients/record'

type Props = {
  orgId: string
  patient: {
    id: string
    name: string
    preferredName: string | null
    phone: string | null
    email: string | null
    status: 'active' | 'inactive'
    birthDate: string | null
    age: number | null
    maskedTaxId: string | null
    updatedAt: string
  }
  // undefined = sem permissão (o quadro não aparece); null = nada a mostrar.
  cards: {
    next?: { when: string; service: string | null } | null
    lastVisit?: string | null
    sales?: {
      id: string
      service: string
      remaining: number
      quantity: number
      validUntil: string | null
    }[]
    finance?: { open: string; overdue: string }
  }
  tabs: PatientRecordTab[]
  tab: PatientRecordTab | null
  rows: { id: string; title: string; detail: string; status: string }[]
  notice: string | null
  details: { label: string; value: string; href?: string }[]
  actions: React.ReactNode
  canEdit: boolean
  canArchive: boolean
}

export function PatientRecordView({
  orgId,
  patient,
  cards,
  tabs,
  tab,
  rows,
  notice,
  details,
  actions,
  canEdit,
  canArchive,
}: Props) {
  const t = useTranslations('patients')
  const router = useRouter()
  const [revealed, setRevealed] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [pending, startTransition] = useTransition()

  const errorText = (code: string | null | undefined) =>
    code && t.has(`errors.${code}` as never) ? t(`errors.${code}` as never) : t('errors.generic')
  const label = (key: string) =>
    t.has(`record.${key}` as never) ? t(`record.${key}` as never) : key

  function reveal() {
    setError(null)
    startTransition(async () => {
      const res = await revealPatientTaxId(orgId, patient.id)
      if (res.ok) setRevealed(res.taxId)
      else setError(errorText(res.error))
    })
  }

  function toggleStatus() {
    setError(null)
    startTransition(async () => {
      const next = patient.status === 'active' ? 'inactive' : 'active'
      const res = await setPatientStatus(orgId, patient.id, next, patient.updatedAt)
      if (res.error) setError(errorText(res.error))
      else router.refresh()
    })
  }

  function archive() {
    setError(null)
    startTransition(async () => {
      const res = await archivePatient(orgId, patient.id, patient.updatedAt)
      if (res.error) {
        setError(errorText(res.error))
        setConfirming(false)
      } else router.push('/pacientes')
    })
  }

  const card = 'rounded-md border p-3'
  const caption = 'text-xs text-muted-foreground'

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold break-words text-ink">{patient.name}</h1>
          <p className={caption}>
            {[patient.preferredName, label(patient.status)].filter(Boolean).join(' · ')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {actions}
          {patient.phone ? (
            <Button asChild variant="outline">
              <a
                href={`https://wa.me/${patient.phone.replace(/\D/g, '')}`}
                target="_blank"
                rel="noreferrer"
              >
                WhatsApp
              </a>
            </Button>
          ) : null}
          {canEdit ? (
            <Button asChild variant="outline">
              <Link href={`/pacientes/${patient.id}?editar=1`}>{label('edit')}</Link>
            </Button>
          ) : null}
          {canEdit ? (
            <Button variant="outline" onClick={toggleStatus} disabled={pending}>
              {patient.status === 'active' ? label('inactivate') : label('activate')}
            </Button>
          ) : null}
          {canArchive ? (
            <Button variant="destructive" onClick={() => setConfirming(true)} disabled={pending}>
              {label('archive')}
            </Button>
          ) : null}
        </div>
      </header>

      {error ? <Alert variant="danger">{error}</Alert> : null}

      {confirming ? (
        <div role="alertdialog" aria-label={label('archive')} className="rounded-md border p-4">
          <p>{label('archiveConfirm')}</p>
          <div className="mt-3 flex gap-2">
            <Button variant="destructive" onClick={archive} disabled={pending}>
              {label('archiveYes')}
            </Button>
            <Button variant="outline" onClick={() => setConfirming(false)} disabled={pending}>
              {label('cancel')}
            </Button>
          </div>
        </div>
      ) : null}

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className={caption}>{label('phone')}</dt>
          <dd>{patient.phone ?? '—'}</dd>
        </div>
        <div>
          <dt className={caption}>{label('email')}</dt>
          <dd className="break-all">{patient.email ?? '—'}</dd>
        </div>
        <div>
          <dt className={caption}>{label('birthDate')}</dt>
          <dd>
            {patient.birthDate ?? '—'}
            {patient.age !== null ? ` (${t('record.age', { age: patient.age })})` : ''}
          </dd>
        </div>
        <div>
          <dt className={caption}>{label('taxId')}</dt>
          <dd className="flex gap-2">
            <span data-testid="tax-id">{revealed ?? patient.maskedTaxId ?? '—'}</span>
            {patient.maskedTaxId && !revealed ? (
              <button type="button" className="underline" onClick={reveal} disabled={pending}>
                {label('reveal')}
              </button>
            ) : null}
          </dd>
        </div>
        {details.map((d) => (
          <div key={`${d.label}-${d.value}`}>
            <dt className={caption}>{d.label}</dt>
            <dd className="break-words">
              {d.href ? (
                <Link href={d.href} className="underline">
                  {d.value}
                </Link>
              ) : (
                d.value
              )}
            </dd>
          </div>
        ))}
      </dl>

      <section
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
        data-testid="record-cards"
      >
        {cards.next !== undefined ? (
          <div className={card}>
            <p className={caption}>{label('cardNext')}</p>
            <p className="font-medium">{cards.next?.when ?? label('none')}</p>
            {cards.next?.service ? <p className={caption}>{cards.next.service}</p> : null}
          </div>
        ) : null}
        {cards.sales !== undefined ? (
          <div className={card}>
            <p className={caption}>{label('cardRemaining')}</p>
            <p className="font-medium">{cards.sales.reduce((sum, s) => sum + s.remaining, 0)}</p>
            {cards.sales.map((s) => (
              <p key={s.id} className={caption}>
                {t('record.saleBalance', {
                  service: s.service,
                  remaining: s.remaining,
                  quantity: s.quantity,
                })}
                {s.validUntil ? ` · ${t('record.validUntil', { date: s.validUntil })}` : ''}
              </p>
            ))}
          </div>
        ) : null}
        {cards.lastVisit !== undefined ? (
          <div className={card}>
            <p className={caption}>{label('cardLastVisit')}</p>
            <p className="font-medium">{cards.lastVisit ?? label('none')}</p>
          </div>
        ) : null}
        {cards.finance ? (
          <div className={card}>
            <p className={caption}>{label('cardFinance')}</p>
            <p className="font-medium">{t('record.open', { value: cards.finance.open })}</p>
            <p className={caption}>{t('record.overdue', { value: cards.finance.overdue })}</p>
          </div>
        ) : null}
      </section>

      {tab ? (
        <>
          <nav className="flex gap-2 border-b" aria-label={label('tabs')}>
            {tabs.map((item) => (
              <Link
                key={item}
                href={`/pacientes/${patient.id}?aba=${item}`}
                aria-current={tab === item ? 'page' : undefined}
                className={tab === item ? 'border-b-2 border-primary px-2 py-1' : 'px-2 py-1'}
              >
                {label(`tab_${item}`)}
              </Link>
            ))}
          </nav>
          {notice ? <p className={caption}>{notice}</p> : null}
          {rows.length === 0 ? (
            <p>{label('empty')}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {rows.map((row) => (
                <li key={row.id} className="rounded border p-2">
                  <span className="font-medium">{row.title}</span> · {row.detail} ·{' '}
                  {label(`status_${row.status}`)}
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}
    </div>
  )
}
