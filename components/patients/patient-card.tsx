'use client'
// Peças de um paciente na lista (usadas pela tabela do computador e pelos cartões) e o cartão do
// celular, como no desenho: o link do nome cobre o cartão inteiro e o WhatsApp fica por cima.
import { MessageCircle } from 'lucide-react'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { MemberAvatar } from '@/components/settings/team/MemberAvatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import type { PatientBadge } from '@/lib/patients/badge'
import { sessionsPercent } from '@/lib/patients/list'
import { cn } from '@/lib/utils'
import type { PatientListRow } from './list-table'

const BADGE_VARIANT = {
  active: 'ok',
  inactive: 'neutral',
  overdue: 'danger',
  return: 'warn',
} as const satisfies Record<PatientBadge, string>

const shortDate = (day: string, locale: string) =>
  new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`))

export function PatientSituation({ badge }: { badge: PatientBadge }) {
  const t = useTranslations('patients')
  return (
    <Badge variant={BADGE_VARIANT[badge]} data-testid="patient-badge">
      {t(`status.${badge}`)}
    </Badge>
  )
}

/** "telefone · e-mail" ou, no dependente, "telefone · dependente de X". */
export function PatientContact({ patient }: { patient: PatientListRow }) {
  const t = useTranslations('patients')
  return (
    <p className="text-xs [overflow-wrap:anywhere] text-muted-foreground">
      {patient.phone ?? t('noPhone')}
      {patient.responsibleName ? (
        <>
          {' · '}
          <span data-testid="patient-responsible">
            {t('table.dependentOf', { name: patient.responsibleName })}
          </span>
        </>
      ) : patient.email ? (
        ` · ${patient.email}`
      ) : null}
    </p>
  )
}

export function PatientPlan({ patient }: { patient: PatientListRow }) {
  const t = useTranslations('patients')
  const locale = useLocale()
  if (!patient.planName) {
    return (
      <>
        <p className="text-ink">{t('table.noPlan')}</p>
        <p className="text-xs text-muted-foreground">{t('table.noneActive')}</p>
      </>
    )
  }
  const title =
    patient.planKind && patient.planQuantity !== null
      ? t(patient.planKind === 'plan' ? 'table.planPlan' : 'table.planPackage', {
          name: patient.planName,
          quantity: patient.planQuantity,
        })
      : patient.planName
  const details = [
    patient.planSoldOn ? t('table.soldOn', { date: shortDate(patient.planSoldOn, locale) }) : null,
    patient.planOthers ? t('table.planOthers', { count: patient.planOthers }) : null,
  ].filter(Boolean)
  return (
    <>
      <p className="text-[0.93em] font-bold [overflow-wrap:anywhere] text-ink">{title}</p>
      <p className="text-xs text-muted-foreground">{details.join(' · ')}</p>
    </>
  )
}

export function PatientSessions({ patient }: { patient: PatientListRow }) {
  const t = useTranslations('patients')
  const percent = sessionsPercent(patient.sessionsRemaining, patient.sessionsTotal)
  const label =
    percent === null
      ? null
      : t('table.sessionsLeft', {
          remaining: patient.sessionsRemaining ?? 0,
          total: patient.sessionsTotal ?? 0,
        })
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-foreground">{label ?? t('table.noPackage')}</span>
      {label === null ? (
        // Sem pacote não há o que medir: a barra vazia é só o desenho.
        <span aria-hidden="true" className="h-2 w-full rounded-full bg-muted" />
      ) : (
        <Progress value={percent} max={100} aria-label={label} />
      )}
    </div>
  )
}

export function PatientLastVisit({ days }: { days: number | null }) {
  const t = useTranslations('patients')
  return (
    <>
      {days === null
        ? t('table.noVisits')
        : days === 0
          ? t('table.today')
          : days === 1
            ? t('table.yesterday')
            : t('table.daysAgo', { days })}
    </>
  )
}

export function PatientWhatsApp({
  patient,
  className,
}: {
  patient: PatientListRow
  className?: string
}) {
  const t = useTranslations('patients')
  if (!patient.whatsappHref) return null
  return (
    <Button asChild variant="outline" size="icon" className={cn('shrink-0', className)}>
      <Link
        href={patient.whatsappHref}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={t('table.whatsapp', { name: patient.name })}
        data-testid="patient-whatsapp"
      >
        <MessageCircle aria-hidden="true" />
      </Link>
    </Button>
  )
}

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  )
}

export function PatientCard({
  patient,
  canSeePackages,
}: {
  patient: PatientListRow
  canSeePackages: boolean
}) {
  const t = useTranslations('patients')
  return (
    <li
      data-testid="patient-card"
      className="relative flex flex-col gap-2 border-b px-3.5 py-3 last:border-b-0"
    >
      <div className="flex items-start gap-2.5">
        <MemberAvatar name={patient.name} />
        <div className="min-w-0 flex-1">
          <Link
            href={`/pacientes/${patient.id}`}
            className="font-semibold [overflow-wrap:anywhere] text-primary-ink underline underline-offset-3 after:absolute after:inset-0 after:z-[1] focus-visible:outline-none focus-visible:after:outline-3 focus-visible:after:-outline-offset-3 focus-visible:after:outline-ring focus-visible:after:outline-solid"
          >
            {patient.name}
          </Link>
          <PatientContact patient={patient} />
        </div>
        <PatientWhatsApp patient={patient} className="relative z-[2]" />
      </div>
      <dl className="flex flex-col gap-2">
        <Line label={t('table.status')}>
          <PatientSituation badge={patient.badge} />
        </Line>
        {canSeePackages ? (
          <>
            <Line label={t('table.planShort')}>
              <PatientPlan patient={patient} />
            </Line>
            <Line label={t('table.sessions')}>
              <div className="w-[150px] text-left">
                <PatientSessions patient={patient} />
              </div>
            </Line>
          </>
        ) : null}
        <Line label={t('table.lastVisit')}>
          <PatientLastVisit days={patient.lastVisitDays} />
        </Line>
      </dl>
    </li>
  )
}
