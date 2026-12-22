'use client'
// O número do menu ao vivo (2.4n, P1). Um canal de `conversations` da clínica ativa; a rajada vira
// UMA leitura de /api/v1/inbox/badge por segundo; a releitura de segurança de 45 s cura o que o
// canal perdeu. O valor do servidor é o inicial (e vale de novo quando a página se refaz).
import { useCallback, useEffect, useRef, useState } from 'react'
import { useReloader } from '@/hooks/inbox/useReloader'
import { useRealtimeChannel } from '@/hooks/realtime/useRealtimeChannel'
import { useSafetyRefetch } from '@/hooks/realtime/useSafetyRefetch'
import { fetchBadge, type BadgeCounts } from '@/lib/notifications/notice'

export const BADGE_BURST_MS = 1_000

export function useLiveBadge(
  orgId: string,
  initial: BadgeCounts,
  onConversationEvent: (payload: unknown) => void,
): BadgeCounts {
  // O valor do servidor vale de novo quando a página se refaz com outro número (derivado no desenho).
  const key = `${initial.unread}:${initial.waiting}`
  const [state, setState] = useState({ key, counts: initial })
  if (state.key !== key) setState({ key, counts: initial })
  const counts = state.counts
  const latest = useRef(counts)
  useEffect(() => {
    latest.current = counts
  }, [counts])

  const reread = useCallback(async () => {
    const next = await fetchBadge(orgId)
    if (next === null) return { changed: false, failed: true }
    const value = next === 'forbidden' ? { unread: 0, waiting: 0 } : next
    const changed =
      value.unread !== latest.current.unread || value.waiting !== latest.current.waiting
    latest.current = value
    setState((s) => ({ ...s, counts: value }))
    return { changed, failed: false }
  }, [orgId])

  const reloader = useReloader(reread, BADGE_BURST_MS)
  const { lastDelivery } = useRealtimeChannel({
    name: `live-badge-${orgId}`,
    postgresChanges: { event: '*', table: 'conversations', filter: `organization_id=eq.${orgId}` },
    onChange: (payload) => {
      onConversationEvent(payload)
      reloader.request()
    },
  })
  useSafetyRefetch({ refetch: reloader.now, lastDelivery })
  return counts
}
