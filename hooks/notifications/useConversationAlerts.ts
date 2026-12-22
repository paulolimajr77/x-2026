'use client'
// "Aguarda uma pessoa" e "Conversa atribuída a você" (2.4n, P4). Porte de useCrmAlerts,
// aviso-de-negocio e eventos-do-negocio do Deskcomm. Decide pelo estado JÁ VISTO, nunca pelo `old`
// do Realtime (que vem só com o id); linha ainda não vista pergunta à rota e só avisa se o carimbo
// (no relógio do servidor) tem menos de 2 minutos. Assumir a conversa você mesmo não avisa.
import { useCallback, useRef } from 'react'
import { deliverNotice } from '@/lib/notifications/deliver'
import { fetchNotice } from '@/lib/notifications/notice'
import { isFreshNotice } from '@/lib/notifications/policy'
import { kindPrefs } from '@/lib/notifications/prefs'
import { useNoticeLabels } from './useInboundAlerts'

type Seen = { handoffAt: string | null; assignedTo: string | null }
const SEEN_MAX = 500

function readRow(
  payload: unknown,
): { id: string; handoffAt: string | null; assignedTo: string | null } | null {
  if (!payload || typeof payload !== 'object') return null
  const e = payload as { eventType?: unknown; new?: Record<string, unknown> | null }
  if (e.eventType !== 'UPDATE' && e.eventType !== 'INSERT') return null
  const row = e.new
  if (!row || typeof row.id !== 'string') return null
  return {
    id: row.id,
    handoffAt: typeof row.handoff_at === 'string' ? row.handoff_at : null,
    assignedTo: typeof row.assigned_user_id === 'string' ? row.assigned_user_id : null,
  }
}

/** Devolve o tratador dos eventos de `conversations` (o canal é o do número do menu). */
export function useConversationAlerts(orgId: string): (payload: unknown) => void {
  const { t } = useNoticeLabels()
  const seen = useRef(new Map<string, Seen>())

  return useCallback(
    (payload: unknown) => {
      const row = readRow(payload)
      if (!row) return
      const before = seen.current.get(row.id)
      seen.current.set(row.id, { handoffAt: row.handoffAt, assignedTo: row.assignedTo })
      if (seen.current.size > SEEN_MAX) seen.current.delete(seen.current.keys().next().value!)

      // Pedido novo de pessoa (e ninguém cuida ainda) ou conversa passada a alguém (talvez eu).
      const handoffChanged =
        row.handoffAt !== null && row.assignedTo === null && row.handoffAt !== before?.handoffAt
      const assignedChanged = row.assignedTo !== null && row.assignedTo !== before?.assignedTo
      if (!handoffChanged && !assignedChanged) return

      void (async () => {
        const fetched = await fetchNotice(orgId, row.id, null)
        if (fetched === 'skip') return
        const notice = fetched
        // Falha da rota: avisa só o pedido de pessoa (a atribuição precisa saber se é comigo).
        const iAmTheOne = notice ? row.assignedTo === notice.me : false
        const neutral = { title: t('newMessage'), body: '' }
        const common = {
          conversationId: row.id,
          actionLabel: t('open'),
          neutral,
          lockScreen: notice?.lockScreen ?? ('hidden' as const),
          channelName: null,
          colored: notice?.color ?? false,
          soundUrl: notice?.soundUrl ? `${notice.soundUrl}&org=${orgId}` : null,
        }
        if (handoffChanged) {
          if (notice && (!notice.notify || !isFreshNotice(notice.handoffAt, notice.now))) return
          deliverNotice({
            ...common,
            kind: 'handoff',
            prefs: kindPrefs(notice?.me ?? null, orgId, 'handoff'),
            title: t('waitingPerson'),
            body: notice?.title ?? '',
          })
          return
        }
        if (!notice || !iAmTheOne) return
        // Eu mesmo assumi, ou o carimbo é antigo: não avisa.
        if (notice.assignedBy === notice.me || !isFreshNotice(notice.assignedAt, notice.now)) return
        deliverNotice({
          ...common,
          kind: 'conversation_assigned',
          prefs: kindPrefs(notice.me, orgId, 'conversation_assigned'),
          title: t('assignedToYou'),
          body: notice.title,
        })
      })()
    },
    [t, orgId],
  )
}
