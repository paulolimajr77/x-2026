'use client'
import { Lock, MessageCircle, Plus, Power, TriangleAlert } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { EmptyState } from '@/components/layout/EmptyState'
import { PageHeader } from '@/components/layout/PageHeader'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useRealtimeChannel } from '@/hooks/realtime/useRealtimeChannel'
import { ChannelCard, type ChannelView } from './ChannelCard'
import { ConnectWhatsAppPanel } from './ConnectWhatsAppPanel'
import { PauseBanner, SchedulePauseDialog, type PauseView } from './ScheduledPause'
import type { Assignee } from '@/lib/inbox/types'

export function ChannelsList({
  breadcrumb,
  channels,
  pauses,
  canConnect,
  canDisconnect,
  isAdmin,
  maxChannels,
  usedChannels,
  wahaAvailable,
  today,
  timezone,
  people,
}: {
  breadcrumb: string
  channels: ChannelView[]
  pauses: PauseView[]
  canConnect: boolean
  canDisconnect: boolean
  isAdmin: boolean
  maxChannels: number
  usedChannels: number
  wahaAvailable: boolean
  today: string
  timezone: string
  /** Quem pode receber conversas (Responsáveis por número). */
  people: Assignee[]
}) {
  const t = useTranslations('whatsappChannels')
  // null = fechado; 'new' = canal novo; senão, o canal que está reconectando.
  const [panel, setPanel] = useState<string | null>(null)
  const [scheduling, setScheduling] = useState(false)
  const limitReached = usedChannels >= maxChannels
  // Restrição, retenção e queda chegam pelo vigia do worker: os cartões se redesenham sozinhos.
  const clinic = useRenderedClinic()
  const router = useRouter()
  useRealtimeChannel({
    name: `channels:${clinic}`,
    postgresChanges: { event: '*', table: 'channels', filter: `organization_id=eq.${clinic}` },
    onChange: () => router.refresh(),
  })

  const actions =
    isAdmin || canConnect ? (
      <>
        {isAdmin ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => setScheduling(true)}
            data-testid="schedule-pause"
          >
            <Power aria-hidden="true" />
            {t('pause.schedule')}
          </Button>
        ) : null}
        {canConnect ? (
          <Button
            type="button"
            onClick={() => setPanel('new')}
            disabled={limitReached || !wahaAvailable}
            data-testid="connect-whatsapp"
          >
            <Plus aria-hidden="true" />
            {t('connect')}
          </Button>
        ) : null}
      </>
    ) : undefined

  return (
    <>
      <PageHeader
        breadcrumb={breadcrumb}
        title={t('title')}
        subtitle={t('subtitle')}
        actions={actions}
      />
      <div className="flex flex-col gap-4">
        {canConnect && limitReached ? (
          <Alert variant="warn" role="note" data-testid="channel-limit">
            <Lock aria-hidden="true" />
            <p>{t('errors.channel_limit_reached', { max: maxChannels })}</p>
          </Alert>
        ) : canConnect && !wahaAvailable ? (
          <Alert variant="warn" role="note" data-testid="no-waha">
            <TriangleAlert aria-hidden="true" />
            <p>{t('noWaha')}</p>
          </Alert>
        ) : null}
        {pauses.map((pause) => (
          <PauseBanner key={pause.id} pause={pause} canCancel={isAdmin} />
        ))}
        {channels.length === 0 ? (
          <EmptyState
            title={t('empty.title')}
            description={t('empty.text')}
            icon={<MessageCircle />}
          />
        ) : (
          <div className="grid items-start gap-4 desk:grid-cols-2">
            {channels.map((channel) => (
              <ChannelCard
                key={channel.id}
                channel={channel}
                canConnect={canConnect}
                canDisconnect={canDisconnect}
                isAdmin={isAdmin}
                today={today}
                timezone={timezone}
                // Com o painel aberto é ele que consulta.
                poll={canConnect && panel === null}
                limitReached={limitReached}
                maxChannels={maxChannels}
                wahaAvailable={wahaAvailable}
                onReconnected={setPanel}
                people={people}
              />
            ))}
          </div>
        )}
      </div>
      {panel === null ? null : (
        <ConnectWhatsAppPanel
          key={panel}
          reconnectId={panel === 'new' ? null : panel}
          reconnectName={channels.find((c) => c.id === panel)?.name ?? ''}
          maxChannels={maxChannels}
          onClose={() => setPanel(null)}
        />
      )}
      {scheduling ? <SchedulePauseDialog onClose={() => setScheduling(false)} /> : null}
    </>
  )
}
