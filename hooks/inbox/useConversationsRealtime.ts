'use client'
// A lista em tempo real (porte de hooks/inbox/useConversationsRealtime.ts do Deskcomm). O canal
// herda a RLS de `conversations`: o filtro pela clínica é economia, não a barreira.
import { useRealtimeChannel } from '@/hooks/realtime/useRealtimeChannel'
import { useSafetyRefetch, type Refetched } from '@/hooks/realtime/useSafetyRefetch'
import { useReloader } from './useReloader'

export function useConversationsRealtime<T>(
  orgId: string,
  {
    apply,
    reload,
    check,
    onEvent,
  }: {
    /** true = o evento entrou na tela sem precisar de releitura. */
    apply: (payload: unknown) => boolean
    reload: () => Promise<T>
    /** A releitura de segurança; `reread` é a mesma leitura dos eventos, sem atropelo. */
    check: (reread: () => Promise<T>) => Promise<Refetched>
    onEvent: () => void
  },
) {
  const reloader = useReloader(reload, 1500)
  const { status, lastDelivery } = useRealtimeChannel({
    name: `inbox-${orgId}`,
    postgresChanges: {
      event: '*',
      table: 'conversations',
      filter: `organization_id=eq.${orgId}`,
    },
    onChange: (payload) => {
      onEvent()
      reloader.touch()
      if (!apply(payload)) reloader.request()
    },
  })
  const { divergences } = useSafetyRefetch({
    refetch: () => check(reloader.now),
    lastDelivery,
  })
  return { status, divergences, reload: reloader.now }
}
