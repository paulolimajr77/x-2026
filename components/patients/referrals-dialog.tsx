'use client'
// "Pacientes indicados" (1.12; doc 12 §4b): quem chegou por indicação deste paciente.
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { listReferrals, type ReferralsResult } from '@/lib/patients/intake-actions'

export function ReferralsDialog({
  patientId,
  patientName,
  onClose,
}: {
  patientId: string
  patientName: string
  onClose: () => void
}) {
  const t = useTranslations('patients.intake')
  const clinic = useRenderedClinic()
  const [result, setResult] = useState<ReferralsResult | null>(null)

  useEffect(() => {
    let current = true
    listReferrals(clinic, patientId)
      .then((res) => current && setResult(res))
      .catch(() => current && setResult({ ok: false, error: 'generic' }))
    return () => {
      current = false
    }
  }, [clinic, patientId])

  return (
    <CenterDialog title={t('referralsTitle')} onClose={onClose} testId="referrals-dialog">
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          {t('referralsIntro', { name: patientName })}
        </p>
        {result === null ? (
          <p className="text-sm">{t('loading')}</p>
        ) : !result.ok ? (
          <Alert variant="danger">
            {t.has(`errors.${result.error}` as never)
              ? t(`errors.${result.error}` as never)
              : t('errors.generic')}
          </Alert>
        ) : result.referrals.length === 0 ? (
          <p className="text-sm">{t('referralsEmpty')}</p>
        ) : (
          <ul className="flex flex-col divide-y">
            {result.referrals.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Link href={`/pacientes/${p.id}`} className="font-medium break-words underline">
                  {p.name}
                </Link>
                <span className="text-xs text-muted-foreground">
                  {t('referralsSince', { date: p.since })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </CenterDialog>
  )
}
