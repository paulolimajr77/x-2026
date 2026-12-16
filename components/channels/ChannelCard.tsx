'use client'
import { MessageCircle, Power, RefreshCw, Sparkles, TriangleAlert } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useEffect, useId, useState, useTransition } from 'react'
import { CenterDialog } from '@/components/layout/CenterDialog'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { MoreMenu, type MoreMenuItem } from '@/components/layout/MoreMenu'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  disconnectChannel,
  reconnectChannel,
  reenableChannel,
  renameChannel,
  setChannelPaused,
  type ChannelActionResult,
} from '@/lib/channels/actions'
import { CODIGO_NUMERO_RESTRITO } from '@/lib/channels/restricao-na-reconexao'
import { effectiveProtection, type Protection } from '@/lib/channels/pacing'
import type { Assignee } from '@/lib/inbox/types'
import { ChannelHealthNotice, type ChannelHold } from './ChannelHealthNotice'
import { ChannelStatusBadge } from './ChannelStatusBadge'
import { ProtectionPanel } from './ProtectionPanel'
import { ResponsiblesDialog } from './ResponsiblesDialog'
import { RiskNotice } from './RiskNotice'
import { formatPhoneInternational, useChannelPoll } from './QrCodeView'

export type ChannelView = {
  id: string
  name: string
  status: string
  phone: string | null
  changedAt: string | null
  changedDay: string | null
  testMode: boolean
  /** 463 ou 475 enquanto a restrição do WhatsApp vale; o status continua "conectado". */
  restricted: string | null
  hold: ChannelHold | null
  paused: boolean
  protection: Partial<Protection>
  /** Ids guardados em channel_responsibles, inclusive quem já saiu. */
  responsibles: string[]
}

type Confirm =
  | 'whatsappDisconnect'
  | 'whatsappPause'
  | 'whatsappReconnect'
  | 'whatsappReconnectRestricted'
  | 'whatsappReenable'

// Piso do banco (reserve_send_slot) entre conversas começadas pela clínica.
const MIN_INITIATED_GAP_SECONDS = 5

function ProtectionSummary({
  stored,
  onEdit,
}: {
  stored: Partial<Protection>
  onEdit?: () => void
}) {
  const t = useTranslations('whatsappChannels.summary')
  const p = effectiveProtection(stored)
  const rows = [
    ['replies', t('repliesValue', { min: p.minGapSeconds, jitter: p.jitterSeconds })],
    [
      'initiated',
      t('initiatedValue', {
        gap: Math.max(MIN_INITIATED_GAP_SECONDS, stored.minGapSeconds ?? 0),
      }),
    ],
    ['hour', t('hourValue', { max: p.maxPerHour })],
    ['day', t('dayValue', { max: p.dailyCap })],
  ] as const
  return (
    <details open>
      <summary className="min-h-7 cursor-pointer font-bold max-desk:min-h-11">{t('title')}</summary>
      {onEdit ? (
        <Button
          type="button"
          variant="link"
          className="h-auto px-0"
          onClick={onEdit}
          data-testid="edit-protection"
        >
          {t('edit')}
        </Button>
      ) : null}
      <dl className="grid grid-cols-[minmax(0,9em)_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
        {rows.map(([key, value]) => (
          <div key={key} className="contents">
            <dt className="text-muted-foreground">{t(key)}</dt>
            <dd className="break-words">{value}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

export function ChannelCard({
  channel,
  canConnect,
  canDisconnect,
  isAdmin,
  today,
  timezone,
  poll,
  limitReached,
  maxChannels,
  wahaAvailable,
  onReconnected,
  people,
}: {
  channel: ChannelView
  canConnect: boolean
  canDisconnect: boolean
  isAdmin: boolean
  today: string
  timezone: string
  poll: boolean
  limitReached: boolean
  maxChannels: number
  wahaAvailable: boolean
  onReconnected: (channelId: string) => void
  people: Assignee[]
}) {
  const t = useTranslations('whatsappChannels')
  const tc = useTranslations('confirmations')
  const ti = useTranslations('inbox')
  const clinic = useRenderedClinic()
  const nameId = useId()
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [accepted, setAccepted] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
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
      // Tela velha: o número foi restrito depois que ela abriu. Pergunta de novo, com o aviso.
      if (result.error === CODIGO_NUMERO_RESTRITO) {
        router.refresh()
        return setConfirm('whatsappReconnectRestricted')
      }
      if (!result.ok) return setError(result.error ?? 'generic')
      if (result.warning) setWarning(result.warning)
      then?.()
    })
  }

  const confirmed = () => {
    const what = confirm
    setConfirm(null)
    if (what === 'whatsappDisconnect') {
      setDisconnecting(true)
      run(() => disconnectChannel(clinic, channel.id).finally(() => setDisconnecting(false)))
    } else if (what === 'whatsappPause') run(() => setChannelPaused(clinic, channel.id, true))
    else {
      run(
        () =>
          what === 'whatsappReenable'
            ? reenableChannel(clinic, channel.id, { riskAccepted: true })
            : reconnectChannel(clinic, channel.id, what === 'whatsappReconnectRestricted'),
        () => onReconnected(channel.id),
      )
    }
  }

  const off = channel.status === 'disabled'
  const askReconnect = () =>
    setConfirm(channel.restricted ? 'whatsappReconnectRestricted' : 'whatsappReconnect')
  const activeNames = people
    .filter((p) => channel.responsibles.includes(p.user_id))
    .map((p) => p.name || ti('noName'))
  const failed = channel.status === 'error'
  const phone = channel.phone ? formatPhoneInternational(channel.phone) : null
  const blocked = limitReached
    ? t('reenableLimit', { max: maxChannels })
    : wahaAvailable
      ? null
      : t('noWaha')
  const menu: MoreMenuItem[] = []
  if (!off && canConnect) {
    menu.push(
      {
        key: 'rename',
        label: t('menu.rename'),
        description: t('menu.renameHint'),
        onSelect: () => setRenaming(channel.name),
      },
      {
        key: 'reconnect',
        label: t('menu.reconnect'),
        description: t('menu.reconnectHint'),
        onSelect: askReconnect,
      },
    )
  }
  if (!off && canDisconnect) {
    menu.push({
      key: 'disconnect',
      label: t('menu.disconnect'),
      description: t('menu.disconnectHint'),
      onSelect: () => setConfirm('whatsappDisconnect'),
      testId: 'disconnect-action',
    })
  }

  return (
    <Card className="min-w-0" data-testid="channel-row" data-status={channel.status}>
      <CardContent className="flex flex-col items-start gap-3">
        <div className="flex w-full items-start gap-3">
          <span className="flex size-9 flex-none items-center justify-center rounded-lg bg-primary-soft text-primary-ink">
            <MessageCircle aria-hidden="true" className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[1.1em] font-semibold break-words">{channel.name}</h2>
            <p className="text-xs break-words text-muted-foreground">
              {t('type')}
              {phone ? (
                <>
                  {' · '}
                  <span data-testid="channel-phone">{phone}</span>
                </>
              ) : null}
            </p>
          </div>
          <div className="flex flex-none flex-wrap items-center justify-end gap-2">
            {channel.paused && !off ? <Badge variant="warn">{t('paused')}</Badge> : null}
            <ChannelStatusBadge status={channel.status} />
            <MoreMenu items={menu} testId="channel-menu" />
          </div>
        </div>

        {off ? (
          <p className="text-xs text-muted-foreground">
            {channel.changedDay ? t('offSince', { date: channel.changedDay }) : t('off')}
          </p>
        ) : channel.changedAt ? (
          <p className="text-xs text-muted-foreground">
            {t(channel.status === 'connected' ? 'connectedSince' : 'changedAt', {
              at: channel.changedAt,
            })}
          </p>
        ) : null}

        {off ? null : <ChannelHealthNotice restricted={channel.restricted} hold={channel.hold} />}

        {disconnecting ? (
          <p role="status" className="text-sm font-semibold" data-testid="channel-disconnecting">
            {t('disconnecting')}
          </p>
        ) : null}

        {off && canConnect ? (
          <>
            <Button
              type="button"
              disabled={pending || blocked !== null}
              onClick={() => {
                setAccepted(false)
                setConfirm('whatsappReenable')
              }}
              data-testid="reenable-channel"
            >
              <RefreshCw aria-hidden="true" />
              {t('reenable')}
            </Button>
            <p className="text-xs text-muted-foreground">{t('reenableHint')}</p>
            {blocked ? (
              <p className="text-xs text-muted-foreground" data-testid="reenable-blocked">
                {blocked}
              </p>
            ) : null}
          </>
        ) : null}

        {failed ? (
          <>
            <Alert variant="danger" role="note">
              <TriangleAlert aria-hidden="true" />
              <p>{t('failed')}</p>
            </Alert>
            {canConnect ? (
              <Button type="button" disabled={pending} onClick={askReconnect}>
                <RefreshCw aria-hidden="true" />
                {t('menu.reconnect')}
              </Button>
            ) : null}
          </>
        ) : null}

        {!off && canConnect ? (
          <p className="text-sm break-words" data-testid="channel-responsibles">
            {t('responsibles.line', {
              names: activeNames.length
                ? activeNames.join(', ')
                : channel.responsibles.length
                  ? t('responsibles.noneActive')
                  : t('responsibles.everyone'),
            })}{' '}
            ·{' '}
            <Button
              type="button"
              variant="link"
              className="h-auto px-0"
              onClick={() => setChoosing(true)}
              data-testid="edit-responsibles"
            >
              {t('responsibles.change')}
            </Button>
          </p>
        ) : null}

        {off || failed ? null : (
          <>
            {channel.testMode ? (
              <Alert variant="ai" role="note">
                <Sparkles aria-hidden="true" />
                <p className="font-bold">{t('testMode')}</p>
              </Alert>
            ) : null}
            <div className="w-full">
              <ProtectionSummary
                stored={channel.protection}
                onEdit={isAdmin ? () => setEditing(true) : undefined}
              />
            </div>
            {canConnect || canDisconnect ? (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() =>
                  channel.paused
                    ? run(() => setChannelPaused(clinic, channel.id, false))
                    : setConfirm('whatsappPause')
                }
              >
                <Power aria-hidden="true" />
                {t(channel.paused ? 'resume' : 'pauseThis')}
              </Button>
            ) : null}
          </>
        )}
        {error ? (
          <Alert variant="danger">
            {t(`errors.${error}` as never, { max: maxChannels } as never)}
          </Alert>
        ) : null}
        {warning ? <Alert variant="warn">{t(`warnings.${warning}` as never)}</Alert> : null}
      </CardContent>

      {confirm ? (
        <ConfirmDialog
          title={tc(`${confirm}.title`, { name: channel.name })}
          description={
            confirm === 'whatsappReenable'
              ? t('reenableHint')
              : confirm === 'whatsappDisconnect' && !phone
                ? tc('whatsappDisconnect.textNoPhone')
                : tc(`${confirm}.text`, { name: channel.name, phone: phone ?? '' })
          }
          confirmLabel={tc(`${confirm}.yes`)}
          pending={pending}
          onConfirm={confirmed}
          confirmDisabled={confirm === 'whatsappReenable' && !accepted}
          onClose={() => setConfirm(null)}
        >
          {confirm === 'whatsappReenable' ? (
            <RiskNotice accepted={accepted} onChange={setAccepted} />
          ) : null}
        </ConfirmDialog>
      ) : null}
      {choosing ? (
        <ResponsiblesDialog
          channelId={channel.id}
          channelName={channel.name}
          selected={channel.responsibles}
          people={people}
          onClose={() => setChoosing(false)}
        />
      ) : null}
      {editing ? (
        <ProtectionPanel
          channelId={channel.id}
          channelName={channel.name}
          stored={channel.protection}
          today={today}
          timezone={timezone}
          onClose={() => setEditing(false)}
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
