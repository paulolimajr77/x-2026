'use client'
import { useTranslations } from 'next-intl'
import { Badge } from '@/components/ui/badge'

const LOOK = {
  pending: ['warn', 'connecting'],
  connecting: ['warn', 'connecting'],
  connected: ['ok', 'connected'],
  disconnected: ['neutral', 'disconnected'],
  disabled: ['neutral', 'disconnected'],
  error: ['danger', 'error'],
} as const

export function ChannelStatusBadge({ status }: { status: string }) {
  const t = useTranslations('whatsappChannels.status')
  const [variant, label] = LOOK[status as keyof typeof LOOK] ?? LOOK.error
  return (
    <Badge variant={variant} data-testid="channel-status">
      {t(label)}
    </Badge>
  )
}
