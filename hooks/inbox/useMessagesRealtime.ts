'use client'
// A conversa aberta em tempo real (porte de hooks/inbox/useMessagesRealtime.ts do Deskcomm): o
// evento traz a linha inteira e entra no fio sem rede; a releitura de segurança cobre o resto.
import { useRealtimeChannel } from '@/hooks/realtime/useRealtimeChannel'
import { useSafetyRefetch, type Refetched } from '@/hooks/realtime/useSafetyRefetch'
import { readMessageEvent, type MessageEvent } from '@/lib/inbox/realtime-message'
import { useReloader } from './useReloader'

export function useMessagesRealtime(
  conversationId: string,
  {
    apply,
    reread,
    onInbound,
  }: {
    /** Aplica no fio; true = o evento não traz tudo, releia. */
    apply: (event: MessageEvent) => boolean
    reread: () => Promise<Refetched>
    onInbound: () => void
  },
) {
  const reloader = useReloader(reread, 0)
  const { status, lastDelivery } = useRealtimeChannel({
    name: `messages-${conversationId}`,
    postgresChanges: {
      event: '*',
      table: 'messages',
      filter: `conversation_id=eq.${conversationId}`,
    },
    onChange: (payload) => {
      const event = readMessageEvent(payload)
      if (!event) return reloader.request()
      if (event.kind === 'ignore') return
      reloader.touch()
      if (apply(event)) reloader.request()
      if (event.kind === 'insert' && event.row.direction === 'in') onInbound()
    },
  })
  const { divergences } = useSafetyRefetch({ refetch: reloader.now, lastDelivery })
  return { status, divergences, reload: reloader.now }
}
