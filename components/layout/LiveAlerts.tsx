'use client'
// Os avisos ao vivo da casca (2.4n): o número de Conversas no menu, o aviso no canto, o som, o
// aviso do navegador e a contagem no título da aba, em QUALQUER tela. Esta casca é a dona dos
// canais ao vivo: a caixa de entrada só remove os dela, e quem derruba tudo (e o token) ao sair ou
// trocar de clínica é este componente.
import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { Toaster } from '@/components/ui/sonner'
import { useConversationAlerts } from '@/hooks/notifications/useConversationAlerts'
import { useAudioUnlock } from '@/hooks/notifications/useAudioUnlock'
import { useInboundAlerts } from '@/hooks/notifications/useInboundAlerts'
import { useLiveBadge } from '@/hooks/notifications/useLiveBadge'
import { useTitleCount } from '@/hooks/notifications/useTitleCount'
import { ensureNotifyServiceWorker } from '@/lib/notifications/service-worker'
import { useNotifyOpenFromServiceWorker } from '@/lib/notifications/notify-open'
import type { BadgeCounts } from '@/lib/notifications/notice'
import { closeRealtime } from '@/lib/supabase/browser'

/** `null` = sem permissão de ver conversas: o menu usa o que veio do servidor (nada). */
const LiveBadgeContext = createContext<BadgeCounts | null>(null)

export function useLiveConversationsBadge(): BadgeCounts | null {
  return useContext(LiveBadgeContext)
}

function Live({
  orgId,
  initial,
  menuWidth,
  children,
}: {
  orgId: string
  initial: BadgeCounts
  menuWidth: string
  children: ReactNode
}) {
  const onConversation = useConversationAlerts(orgId)
  const counts = useLiveBadge(orgId, initial, onConversation)
  useInboundAlerts(orgId)
  useAudioUnlock()
  useTitleCount(counts.unread)
  useNotifyOpenFromServiceWorker()
  useEffect(() => {
    void ensureNotifyServiceWorker()
  }, [])
  // Depois dos canais (mesmo componente, cleanup na ordem): ao sair ou trocar de clínica, o token
  // guardado não serve ao próximo.
  useEffect(() => () => closeRealtime(), [orgId])
  return (
    <LiveBadgeContext.Provider value={counts}>
      {children}
      <Toaster left={menuWidth} />
    </LiveBadgeContext.Provider>
  )
}

export function LiveAlerts({
  orgId,
  canView,
  initial,
  menuWidth,
  children,
}: {
  orgId: string
  /** Tem ai_channels.conversations_view: sem ela não há canal, número nem aviso. */
  canView: boolean
  initial: BadgeCounts
  menuWidth: string
  children: ReactNode
}) {
  if (!canView) return <>{children}</>
  return (
    <Live key={orgId} orgId={orgId} initial={initial} menuWidth={menuWidth}>
      {children}
    </Live>
  )
}
