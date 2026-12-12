'use client'
import { Check, Lock, MessageCircle } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useId, useState, useTransition } from 'react'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { connectWhatsApp } from '@/lib/channels/actions'
import { formatPhoneInternational, QrCodeView } from './QrCodeView'
import { RiskNotice } from './RiskNotice'

const CARD = 'flex min-w-0 flex-col items-start gap-2 rounded-xl border-2 p-4 text-left'

/**
 * Ligar um número: escolha da forma, painel com aviso e código, e a janela de "ligado".
 * Com `reconnectId`, abre direto no código desse canal.
 */
export function ConnectWhatsAppPanel({
  reconnectId,
  reconnectName,
  maxChannels,
  onClose,
}: {
  reconnectId: string | null
  reconnectName: string
  maxChannels: number
  onClose: () => void
}) {
  const t = useTranslations('whatsappChannels')
  const ts = useTranslations('shell')
  const clinic = useRenderedClinic()
  const id = useId()
  const [step, setStep] = useState<'choose' | 'form'>(reconnectId ? 'form' : 'choose')
  const [channelId, setChannelId] = useState(reconnectId)
  const [name, setName] = useState('')
  const [accepted, setAccepted] = useState(false)
  const [connected, setConnected] = useState<{ phone: string | null } | null>(null)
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

  if (step === 'choose') {
    return (
      <CenterDialog
        title={t('connect')}
        header={<p className="mt-1 text-xs text-muted-foreground">{t('panel.chooseHint')}</p>}
        onClose={onClose}
        footer={
          <>
            <Button type="button" variant="outline" onClick={onClose}>
              {ts('cancel')}
            </Button>
            <Button type="button" onClick={() => setStep('form')} data-testid="connect-continue">
              {t('panel.continue')}
            </Button>
          </>
        }
      >
        <div className="grid gap-4 tab:grid-cols-2">
          {/* Só há uma forma disponível: o cartão já vem escolhido. */}
          <button
            type="button"
            aria-pressed="true"
            className={`${CARD} border-brand bg-primary-soft`}
            data-testid="connect-qr"
          >
            <MessageCircle aria-hidden="true" className="size-5 text-primary-ink" />
            <strong>{t('panel.qrTitle')}</strong>
            <span className="text-sm text-muted-foreground">{t('panel.qrText')}</span>
          </button>
          <button type="button" className={`${CARD} opacity-60`} disabled>
            <Lock aria-hidden="true" className="size-5" />
            <strong>{t('panel.officialTitle')}</strong>
            <Badge variant="neutral">{t('panel.soon')}</Badge>
            <span className="text-sm text-muted-foreground">{t('panel.officialText')}</span>
          </button>
        </div>
      </CenterDialog>
    )
  }

  if (connected) {
    return (
      <CenterDialog
        title={t('connected.title')}
        header={<p className="mt-1 text-xs text-muted-foreground">{t('connected.hint')}</p>}
        onClose={onClose}
        footer={
          <Button type="button" onClick={onClose}>
            {t('connected.done')}
          </Button>
        }
      >
        <div role="status" className="flex flex-col items-center gap-3 text-center">
          <span className="flex size-16 items-center justify-center rounded-xl bg-ok-soft text-ok">
            <Check aria-hidden="true" className="size-7" />
          </span>
          {connected.phone ? (
            <strong className="text-[1.6em]">{formatPhoneInternational(connected.phone)}</strong>
          ) : null}
          <p className="flex flex-wrap items-center justify-center gap-2 break-words">
            {t.rich('connected.channel', {
              b: (chunks) => <strong>{chunks}</strong>,
              name: reconnectId ? reconnectName : name,
            })}
            <Badge variant="ok">{t('status.connected')}</Badge>
          </p>
          <Alert variant="ai" role="note">
            <p>{t.rich('connected.testMode', { b: (chunks) => <strong>{chunks}</strong> })}</p>
          </Alert>
        </div>
      </CenterDialog>
    )
  }

  return (
    <SidePanel
      open
      onClose={onClose}
      title={t('panel.title')}
      subtitle={t(channelId ? 'panel.readHint' : 'panel.warnFirst')}
      footerActions={
        channelId ? undefined : (
          <Button
            type="submit"
            form={id}
            disabled={pending || !accepted || !name.trim()}
            data-testid="connect-submit"
          >
            {t('panel.submit')}
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-3.5">
        {reconnectId ? null : (
          <form id={id} onSubmit={submit} className="flex flex-col gap-3.5">
            {error ? (
              <Alert variant="danger">
                {error === 'channel_limit_reached'
                  ? t('errors.channel_limit_reached', { max: maxChannels })
                  : t(`errors.${error}` as never)}
              </Alert>
            ) : null}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-name`}>{t('panel.name')}</Label>
              <Input
                id={`${id}-name`}
                required
                maxLength={80}
                disabled={Boolean(channelId)}
                value={name}
                onChange={(e) => setName(e.target.value)}
                data-testid="channel-name"
              />
            </div>
            <RiskNotice accepted={accepted} disabled={Boolean(channelId)} onChange={setAccepted} />
          </form>
        )}
        {channelId ? <QrCodeView channelId={channelId} onConnected={setConnected} /> : null}
      </div>
    </SidePanel>
  )
}
