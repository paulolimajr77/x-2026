'use client'
// Lista completa: tabela acima de 700 px e um cartão por paciente no celular. Pacote e
// atendimentos só aparecem para quem tem patients.packages_view. Na linha ficam só o link para a
// ficha e o WhatsApp.
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { MemberAvatar } from '@/components/settings/team/MemberAvatar'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { PatientBadge } from '@/lib/patients/badge'
import {
  PatientCard,
  PatientContact,
  PatientLastVisit,
  PatientPlan,
  PatientSessions,
  PatientSituation,
  PatientWhatsApp,
} from './patient-card'

export type PatientListRow = {
  id: string
  name: string
  phone: string | null
  whatsappHref: string | null
  email: string | null
  badge: PatientBadge
  responsibleName: string | null
  /** Dias civis desde a última visita; null = sem visita. */
  lastVisitDays: number | null
  sessionsRemaining: number | null
  sessionsTotal: number | null
  planName: string | null
  planSoldOn: string | null
  planOthers: number | null
  /** Tipo e quantidade vendida, da mesma venda de planName. */
  planKind: 'package' | 'plan' | null
  planQuantity: number | null
}

const HEAD = 'max-desk:px-2 max-desk:whitespace-normal'
const CELL = 'whitespace-normal max-desk:px-2'

export function PatientListTable({
  patients,
  canSeePackages,
}: {
  patients: PatientListRow[]
  canSeePackages: boolean
}) {
  const t = useTranslations('patients')

  return (
    <>
      <div className="max-tab:hidden">
        <Table aria-label={t('table.label')}>
          <TableHeader>
            <TableRow>
              <TableHead className={HEAD}>{t('table.patient')}</TableHead>
              <TableHead className={HEAD}>{t('table.status')}</TableHead>
              {canSeePackages ? (
                <>
                  <TableHead className={HEAD}>{t('table.plan')}</TableHead>
                  <TableHead className={HEAD}>{t('table.sessions')}</TableHead>
                </>
              ) : null}
              <TableHead className={HEAD}>{t('table.lastVisit')}</TableHead>
              <TableHead className={HEAD}>{t('table.whatsappColumn')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {patients.map((p) => (
              <TableRow key={p.id} data-testid="patient-row">
                <TableCell className={CELL}>
                  <div className="flex min-w-0 items-center gap-2.5">
                    <MemberAvatar name={p.name} />
                    <div className="min-w-0">
                      <Link
                        href={`/pacientes/${p.id}`}
                        className="font-semibold [overflow-wrap:anywhere] text-primary-ink underline underline-offset-3"
                      >
                        {p.name}
                      </Link>
                      <PatientContact patient={p} />
                    </div>
                  </div>
                </TableCell>
                <TableCell className={CELL}>
                  <PatientSituation badge={p.badge} />
                </TableCell>
                {canSeePackages ? (
                  <>
                    <TableCell className={CELL}>
                      <PatientPlan patient={p} />
                    </TableCell>
                    <TableCell className={`${CELL} desk:w-[220px]`}>
                      <PatientSessions patient={p} />
                    </TableCell>
                  </>
                ) : null}
                <TableCell className={CELL}>
                  <PatientLastVisit days={p.lastVisitDays} />
                </TableCell>
                <TableCell className={CELL}>
                  <PatientWhatsApp patient={p} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ul className="tab:hidden" aria-label={t('table.label')}>
        {patients.map((p) => (
          <PatientCard key={p.id} patient={p} canSeePackages={canSeePackages} />
        ))}
      </ul>
    </>
  )
}
