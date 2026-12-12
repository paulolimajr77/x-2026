'use client'
import { TriangleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useId, useState, useTransition } from 'react'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert, AlertAction } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cancelChannelPause, scheduleChannelPause } from '@/lib/channels/protection-actions'

/** Início e fim já formatados no fuso da clínica. */
export type PauseView = {
  id: string
  from: string
  fromTime: string
  to: string
  toTime: string
}

export function PauseBanner({ pause, canCancel }: { pause: PauseView; canCancel: boolean }) {
  const t = useTranslations('whatsappChannels')
  const tc = useTranslations('confirmations.whatsappCancelPause')
  const clinic = useRenderedClinic()
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  return (
    <>
      <Alert variant="warn" role="note" data-testid="pause-banner">
        <TriangleAlert aria-hidden="true" />
        <p>
          {t.rich('pause.banner', {
            b: (chunks) => <strong>{chunks}</strong>,
            from: pause.from,
            fromTime: pause.fromTime,
            to: pause.to,
            toTime: pause.toTime,
          })}
        </p>
        {canCancel ? (
          <AlertAction>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setConfirming(true)}
              data-testid="cancel-pause"
            >
              {t('pause.cancel')}
            </Button>
          </AlertAction>
        ) : null}
      </Alert>
      {confirming ? (
        <ConfirmDialog
          title={tc('title')}
          description={tc('text', { from: pause.from, to: pause.to })}
          confirmLabel={tc('yes')}
          pending={pending}
          error={error ? t(`errors.${error}` as never) : null}
          onConfirm={() =>
            startTransition(async () => {
              const result = await cancelChannelPause(clinic, pause.id)
              if (result.ok) setConfirming(false)
              else setError(result.error ?? 'generic')
            })
          }
          onClose={() => setConfirming(false)}
        />
      ) : null}
    </>
  )
}

export function SchedulePauseDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations('whatsappChannels')
  const ts = useTranslations('shell')
  const clinic = useRenderedClinic()
  const id = useId()
  const [when, setWhen] = useState({ starts: '', ends: '' })
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  return (
    <CenterDialog
      title={t('pause.schedule')}
      header={<p className="mt-1 text-xs text-muted-foreground">{t('pause.scope')}</p>}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {ts('cancel')}
          </Button>
          <Button type="submit" form={id} disabled={pending}>
            {t('pause.submit')}
          </Button>
        </>
      }
    >
      <form
        id={id}
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          setError(null)
          startTransition(async () => {
            const result = await scheduleChannelPause(clinic, when.starts, when.ends)
            if (result.ok) onClose()
            else setError(result.error ?? 'generic')
          })
        }}
      >
        {error ? <Alert variant="danger">{t(`errors.${error}` as never)}</Alert> : null}
        <div className="grid gap-3 tab:grid-cols-2">
          {(['starts', 'ends'] as const).map((key) => (
            <div key={key} className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={`${id}-${key}`}>{t(`pause.${key}`)}</Label>
              <Input
                id={`${id}-${key}`}
                type="datetime-local"
                required
                value={when[key]}
                onChange={(e) => setWhen((w) => ({ ...w, [key]: e.target.value }))}
                data-testid={`pause-${key}`}
              />
            </div>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{t('pause.explain')}</p>
      </form>
    </CenterDialog>
  )
}
