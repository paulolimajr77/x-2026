'use client'
// Ponto de saúde das conexões no item Canais do menu, ao vivo (porte de
// components/connections/ConnectionHealthDot.tsx do Deskcomm). Quem lê é o servidor (layout):
// aqui o Realtime só avisa que mudou.
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useRealtimeChannel } from '@/hooks/realtime/useRealtimeChannel'
import type { ConnectionHealth } from '@/lib/channels/connection-health'
import { cn } from '@/lib/utils'

const COLOR: Record<ConnectionHealth, string> = {
  connected: 'bg-ok',
  connecting: 'bg-warn',
  attention: 'bg-warn',
  down: 'bg-destructive motion-safe:animate-pulse',
  none: 'bg-muted-foreground/40',
}

export function ConnectionHealthDot({
  orgId,
  health,
}: {
  orgId: string
  health: ConnectionHealth
}) {
  const t = useTranslations('connectionHealth')
  const router = useRouter()
  useRealtimeChannel({
    name: `channels-dot:${orgId}`,
    postgresChanges: { event: '*', table: 'channels', filter: `organization_id=eq.${orgId}` },
    onChange: () => router.refresh(),
  })
  return (
    <span
      role="img"
      aria-label={t(health)}
      title={t(health)}
      data-testid="connection-health"
      data-health={health}
      className={cn(
        'size-2 flex-none rounded-full rail:absolute rail:top-1 rail:right-1',
        COLOR[health],
      )}
    />
  )
}
