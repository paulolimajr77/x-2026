'use client'
import { useTranslations } from 'next-intl'
import { useId, useState, useTransition } from 'react'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { connectWhatsApp } from '@/lib/channels/actions'
import { QrCodeView } from './QrCodeView'
import { RiskNotice } from './RiskNotice'

const OPTION =
  'h-auto max-desk:h-auto w-full flex-col items-start gap-1 p-3.5 text-left whitespace-normal'

/** Painel "Conectar WhatsApp". Com `reconnectId`, abre direto no QR desse canal. */
export function ConnectWhatsAppPanel({
  reconnectId,
  onClose,
}: {
  reconnectId: string | null
  onClose: () => void
}) {
  const t = useTranslations('whatsappChannels')
  const clinic = useRenderedClinic()
  const id = useId()
  const [step, setStep] = useState<'choose' | 'form'>('choose')
  const [channelId, setChannelId] = useState(reconnectId)
  const [name, setName] = useState('')
  const [accepted, setAccepted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    startTransition(async () => {
      const result = await connectWhatsApp(clinic, { name, riskAccepted: accepted })
      if (result.ok && result.channelId) setChannelId(result.channelId)
      else setError(result.error ?? 'generic')
    })
  }

  return (
    <SidePanel open onClose={onClose} title={t('connect')} cancelLabel={t('panel.close')}>
      {channelId ? (
        <QrCodeView channelId={channelId} />
      ) : step === 'choose' ? (
        <div className="flex flex-col gap-3">
          <Button
            type="button"
            variant="outline"
            className={OPTION}
            onClick={() => setStep('form')}
            data-testid="connect-qr"
          >
            <strong>{t('panel.qrTitle')}</strong>
            <span className="text-sm text-muted-foreground">{t('panel.qrText')}</span>
          </Button>
          <Button type="button" variant="outline" className={OPTION} disabled>
            <span className="flex flex-wrap items-center gap-2">
              <strong>{t('panel.officialTitle')}</strong>
              <Badge variant="neutral">{t('panel.soon')}</Badge>
            </span>
            <span className="text-sm text-muted-foreground">{t('panel.officialText')}</span>
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3.5">
          {error ? <Alert variant="danger">{t(`errors.${error}` as never)}</Alert> : null}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={id}>{t('panel.name')}</Label>
            <Input
              id={id}
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              data-testid="channel-name"
            />
          </div>
          <RiskNotice accepted={accepted} onChange={setAccepted} />
          <Button
            type="submit"
            disabled={pending || !accepted || !name.trim()}
            className="self-start"
            data-testid="connect-submit"
          >
            {t('panel.submit')}
          </Button>
        </form>
      )}
    </SidePanel>
  )
}
