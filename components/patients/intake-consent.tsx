'use client'
// Aceite do termo no pedido de dados preenchido (1.47b): ver o texto exato que o paciente aceitou e
// revogar o consentimento a pedido dele. Nada é apagado: o banco guarda quem revogou, quando e por quê.
import { useTranslations } from 'next-intl'
import { useEffect, useId, useState, useTransition } from 'react'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import {
  getConsentDetail,
  revokeConsent,
  type ConsentDetail,
  type IntakeHistoryResult,
} from '@/lib/patients/intake-actions'

type Row = Extract<IntakeHistoryResult, { ok: true }>['rows'][number]

const REASON_MIN = 5
const REASON_MAX = 200
const BUTTON = 'min-h-11 tab:min-h-0'

function useErrorText() {
  const t = useTranslations('patients.intake.errors')
  return (code: string) => (t.has(code as never) ? t(code as never) : t('generic'))
}

function DetailDialog({ consentId, onClose }: { consentId: string; onClose: () => void }) {
  const t = useTranslations('patients.intake.history.consent')
  const clinic = useRenderedClinic()
  const errorText = useErrorText()
  const [detail, setDetail] = useState<ConsentDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let current = true
    getConsentDetail(clinic, consentId)
      .then((res) => {
        if (!current) return
        if (res.ok) setDetail(res.detail)
        else setError(res.error)
      })
      .catch(() => current && setError('generic'))
    return () => {
      current = false
    }
  }, [clinic, consentId])
  const unknown = t('unknown')
  const facts: [string, string, string?][] = detail
    ? [
        [t('version'), detail.textVersion],
        [t('acceptedAt'), detail.acceptedAtText],
        [t('ip'), detail.ip ?? unknown, 'intake-consent-ip'],
        [t('userAgent'), detail.userAgent ?? unknown, 'intake-consent-ua'],
        ...(detail.revokedAtText
          ? ([
              [t('revokedAt'), detail.revokedAtText],
              [t('revokeReason'), detail.revokeReason ?? unknown],
            ] as [string, string][])
          : []),
      ]
    : []
  return (
    <CenterDialog
      title={t('viewTitle')}
      onClose={onClose}
      testId="intake-consent-dialog"
      footer={
        <Button type="button" variant="outline" onClick={onClose}>
          {t('close')}
        </Button>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        {error ? <Alert variant="danger">{errorText(error)}</Alert> : null}
        {!detail && !error ? <p className="text-muted-foreground">{t('loading')}</p> : null}
        {detail ? (
          <>
            <div>
              <p className="font-medium">{t('text')}</p>
              <p
                className="mt-1 break-words whitespace-pre-line rounded-md border p-3"
                data-testid="intake-consent-text"
              >
                {detail.textShown}
              </p>
            </div>
            <dl className="flex flex-col gap-2">
              {facts.map(([label, value, testId]) => (
                <div key={label}>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="break-words" data-testid={testId}>
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          </>
        ) : null}
      </div>
    </CenterDialog>
  )
}

function RevokeDialog({
  consentId,
  onClose,
  onRevoked,
}: {
  consentId: string
  onClose: () => void
  onRevoked: () => void
}) {
  const t = useTranslations('patients.intake.history.consent')
  const clinic = useRenderedClinic()
  const errorText = useErrorText()
  const id = useId()
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const confirm = () =>
    start(async () => {
      let result: { ok: boolean; error: string | null }
      try {
        result = await revokeConsent(clinic, consentId, reason)
      } catch {
        result = { ok: false, error: 'generic' }
      }
      if (result.ok) onRevoked()
      else setError(result.error)
    })
  return (
    <CenterDialog
      title={t('revokeTitle')}
      onClose={onClose}
      testId="intake-consent-revoke-dialog"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            {t('cancel')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={pending || reason.trim().length < REASON_MIN}
            onClick={confirm}
            data-testid="intake-consent-revoke-confirm"
          >
            {t('confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? <Alert variant="danger">{errorText(error)}</Alert> : null}
        <p className="break-words">{t('revokeText')}</p>
        <Field>
          <FieldLabel htmlFor={id}>{t('reason')}</FieldLabel>
          <Textarea
            id={id}
            value={reason}
            maxLength={REASON_MAX}
            onChange={(e) => setReason(e.target.value)}
            data-testid="intake-consent-revoke-reason"
          />
          <FieldDescription>{t('reasonHint')}</FieldDescription>
        </Field>
      </div>
    </CenterDialog>
  )
}

/** O aceite de um pedido preenchido. Pedido antigo, sem aceite, não mostra nada. */
export function IntakeConsent({ row, onChanged }: { row: Row; onChanged: () => void }) {
  const t = useTranslations('patients.intake.history.consent')
  const [open, setOpen] = useState<'view' | 'revoke' | null>(null)
  const consent = row.consent
  if (!consent) return null
  const revoked = consent.revokedAt !== null
  const revokedKey = consent.revokedByName ? 'revoked' : 'revokedNoName'
  return (
    <div className="mt-2 flex flex-col gap-1 border-t pt-2">
      <p data-testid="intake-consent-line">
        {t('line', { date: row.consentAcceptedAtText ?? '', version: consent.textVersion })}
      </p>
      {revoked ? (
        <p className="text-destructive" data-testid="intake-consent-revoked">
          {t(revokedKey, {
            date: row.consentRevokedAtText ?? '',
            name: consent.revokedByName ?? '',
            reason: consent.revokeReason ?? '',
          })}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={BUTTON}
          onClick={() => setOpen('view')}
          data-testid="intake-consent-view"
        >
          {t('view')}
        </Button>
        {revoked ? null : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={BUTTON}
            onClick={() => setOpen('revoke')}
            data-testid="intake-consent-revoke"
          >
            {t('revoke')}
          </Button>
        )}
      </div>
      {open === 'view' ? (
        <DetailDialog consentId={consent.id} onClose={() => setOpen(null)} />
      ) : null}
      {open === 'revoke' ? (
        <RevokeDialog
          consentId={consent.id}
          onClose={() => setOpen(null)}
          onRevoked={() => {
            setOpen(null)
            onChanged()
          }}
        />
      ) : null}
    </div>
  )
}
