'use client'
import { MessageCircle } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useEffect, useId, useState, useTransition } from 'react'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { EmptyState } from '@/components/layout/EmptyState'
import { PageHeader } from '@/components/layout/PageHeader'
import { RowMenu } from '@/components/layout/RowMenu'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  disconnectChannel,
  reconnectChannel,
  renameChannel,
  setChannelPaused,
  type ChannelActionResult,
} from '@/lib/channels/actions'
import { ChannelStatusBadge } from './ChannelStatusBadge'
import { ConnectWhatsAppPanel } from './ConnectWhatsAppPanel'
import { formatPhoneInternational, useChannelPoll } from './QrCodeView'

export type ChannelView = {
  id: string
  name: string
  status: string
  phone: string | null
  changedAt: string | null
  testMode: boolean
  paused: boolean
  config: unknown
}

// Os mesmos padrões de public.reserve_send_slot (o config do canal vale por cima).
const DEFAULT_PACING = {
  replyGapMs: 1200,
  replyJitterMs: 800,
  initiatedGapSeconds: 5,
  maxPerHour: 120,
  maxInitiatedPerDay: 50,
}

type Confirm = 'whatsappDisconnect' | 'whatsappPause' | 'whatsappReconnect'

function Pacing({ config }: { config: unknown }) {
  const t = useTranslations('whatsappChannels.pacing')
  const own = (config as { pacing?: Partial<typeof DEFAULT_PACING> } | null)?.pacing
  const p = { ...DEFAULT_PACING, ...own }
  return (
    <p className="text-xs text-muted-foreground">
      <strong>{t('title')}: </strong>
      {t('text', {
        min: p.replyGapMs / 1000,
        max: (p.replyGapMs + p.replyJitterMs) / 1000,
        gap: p.initiatedGapSeconds,
        hour: p.maxPerHour,
        day: p.maxInitiatedPerDay,
      })}
    </p>
  )
}

function ChannelRow({
  channel,
  canConnect,
  canDisconnect,
  poll,
  onReconnected,
}: {
  channel: ChannelView
  canConnect: boolean
  canDisconnect: boolean
  poll: boolean
  onReconnected: (channelId: string) => void
}) {
  const t = useTranslations('whatsappChannels')
  const tc = useTranslations('confirmations')
  const clinic = useRenderedClinic()
  const nameId = useId()
  const [menu, setMenu] = useState(false)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  // A linha não guarda estado próprio. Se o banco mudou por fora (webhook, outra aba), a consulta
  // não grava nada e a página não se redesenha sozinha: pede o redesenho aqui.
  const polled = useChannelPoll(
    channel.id,
    poll && ['connecting', 'connected'].includes(channel.status),
    false,
    channel.status === 'connected',
  ).status
  const router = useRouter()
  useEffect(() => {
    if (polled && polled !== channel.status) router.refresh()
  }, [polled, channel.status, router])

  const run = (call: () => Promise<ChannelActionResult>, then?: () => void) => {
    setError(null)
    setWarning(null)
    startTransition(async () => {
      const result = await call()
      if (!result.ok) return setError(result.error ?? 'generic')
      if (result.warning) setWarning(result.warning)
      then?.()
    })
  }

  const confirmed = () => {
    const what = confirm
    setConfirm(null)
    if (what === 'whatsappDisconnect') run(() => disconnectChannel(clinic, channel.id))
    else if (what === 'whatsappPause') run(() => setChannelPaused(clinic, channel.id, true))
    else {
      run(
        () => reconnectChannel(clinic, channel.id),
        () => onReconnected(channel.id),
      )
    }
  }

  const menuLabel = t('menu.label', { name: channel.name })

  return (
    <Card className="min-w-0" data-testid="channel-row" data-status={channel.status}>
      <CardContent className="flex flex-col gap-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[1.1em] font-semibold break-words">{channel.name}</h2>
            <p className="text-sm text-muted-foreground">{t('type')}</p>
          </div>
          {channel.status === 'disabled' || !(canConnect || canDisconnect) ? null : (
            <RowMenu label={menuLabel} testId="channel-menu" open={menu} onOpenChange={setMenu}>
              {canConnect ? (
                <>
                  <DropdownMenuItem onSelect={() => setRenaming(channel.name)}>
                    {t('menu.rename')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setConfirm('whatsappReconnect')}>
                    {t('menu.reconnect')}
                  </DropdownMenuItem>
                </>
              ) : null}
              <DropdownMenuItem
                onSelect={() =>
                  channel.paused
                    ? run(() => setChannelPaused(clinic, channel.id, false))
                    : setConfirm('whatsappPause')
                }
              >
                {t(channel.paused ? 'menu.resume' : 'menu.pause')}
              </DropdownMenuItem>
              {canDisconnect ? (
                <DropdownMenuItem
                  onSelect={() => setConfirm('whatsappDisconnect')}
                  data-testid="disconnect-action"
                >
                  {t('menu.disconnect')}
                </DropdownMenuItem>
              ) : null}
            </RowMenu>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ChannelStatusBadge status={channel.status} />
          {channel.paused ? <Badge variant="warn">{t('paused')}</Badge> : null}
          {channel.testMode ? <Badge variant="ai">{t('testMode')}</Badge> : null}
        </div>
        {channel.phone ? (
          <p className="font-mono" data-testid="channel-phone">
            {formatPhoneInternational(channel.phone)}
          </p>
        ) : null}
        {channel.changedAt ? (
          <p className="text-xs text-muted-foreground">
            {t('changedAt', { at: channel.changedAt })}
          </p>
        ) : null}
        <Pacing config={channel.config} />
        {error ? <Alert variant="danger">{t(`errors.${error}` as never)}</Alert> : null}
        {warning ? <Alert variant="warn">{t(`warnings.${warning}` as never)}</Alert> : null}
      </CardContent>

      {confirm ? (
        <ConfirmDialog
          title={tc(`${confirm}.title`)}
          description={tc(`${confirm}.text`, { name: channel.name })}
          confirmLabel={tc(`${confirm}.yes`)}
          returnFocusLabel={menuLabel}
          pending={pending}
          onConfirm={confirmed}
          onClose={() => setConfirm(null)}
        />
      ) : null}
      {renaming === null ? null : (
        <CenterDialog title={t('menu.rename')} onClose={() => setRenaming(null)}>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              run(
                () => renameChannel(clinic, channel.id, renaming),
                () => setRenaming(null),
              )
            }}
          >
            {error ? <Alert variant="danger">{t(`errors.${error}` as never)}</Alert> : null}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={nameId}>{t('panel.name')}</Label>
              <Input
                id={nameId}
                required
                maxLength={80}
                value={renaming}
                onChange={(e) => setRenaming(e.target.value)}
              />
            </div>
            <Button type="submit" disabled={pending} className="self-end">
              {t('save')}
            </Button>
          </form>
        </CenterDialog>
      )}
    </Card>
  )
}

export function ChannelsList({
  breadcrumb,
  channels,
  canConnect,
  canDisconnect,
}: {
  breadcrumb: string
  channels: ChannelView[]
  canConnect: boolean
  canDisconnect: boolean
}) {
  const t = useTranslations('whatsappChannels')
  // null = fechado; 'new' = canal novo; senão, o canal que está reconectando.
  const [panel, setPanel] = useState<string | null>(null)

  const connectButton = canConnect ? (
    <Button type="button" onClick={() => setPanel('new')} data-testid="connect-whatsapp">
      {t('connect')}
    </Button>
  ) : undefined

  return (
    <>
      <PageHeader
        breadcrumb={breadcrumb}
        title={t('title')}
        subtitle={t('subtitle')}
        actions={connectButton}
      />
      {channels.length === 0 ? (
        <EmptyState
          title={t('empty.title')}
          description={t('empty.text')}
          icon={<MessageCircle />}
        />
      ) : (
        <div className="grid items-start gap-4 desk:grid-cols-2">
          {channels.map((channel) => (
            <ChannelRow
              key={channel.id}
              channel={channel}
              canConnect={canConnect}
              canDisconnect={canDisconnect}
              // Com o painel aberto é ele que consulta.
              poll={canConnect && panel === null}
              onReconnected={setPanel}
            />
          ))}
        </div>
      )}
      {panel === null ? null : (
        <ConnectWhatsAppPanel
          key={panel}
          reconnectId={panel === 'new' ? null : panel}
          onClose={() => setPanel(null)}
        />
      )}
    </>
  )
}
