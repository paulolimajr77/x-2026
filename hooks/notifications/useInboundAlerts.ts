'use client'
// Aviso de mensagem nova do paciente, em qualquer tela (2.4n, P3). Porte de useInboundMessageAlerts
// do Deskcomm: escuta `messages` da clínica ativa, pergunta ao servidor se ESTA pessoa é avisada e
// mostra o aviso. Sem foto (não há avatar) e sem push (2.23).
import { useTranslations } from 'next-intl'
import { useCallback, useRef } from 'react'
import { useRealtimeChannel } from '@/hooks/realtime/useRealtimeChannel'
import { readMessageEvent } from '@/lib/inbox/realtime-message'
import { mediaLabelKey } from '@/lib/inbox/merge'
import { deliverNotice } from '@/lib/notifications/deliver'
import { fetchNotice } from '@/lib/notifications/notice'
import { noticeBody } from '@/lib/notifications/notice-body'
import { shouldNotifyInbound } from '@/lib/notifications/policy'
import { kindPrefs } from '@/lib/notifications/prefs'
import { getOpenConversationId } from './OpenConversationContext'

const SEEN_MAX = 500
// 300 mensagens juntas: no máximo 5 perguntas por segundo ao servidor (o número do menu segue certo).
const ASK_PER_SECOND = 5

export const tabIsFocused = () =>
  typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus()

export function useNoticeLabels() {
  const t = useTranslations('notices')
  const media = useTranslations('inbox')
  return {
    t,
    mediaLabel: (kind: string | null) => {
      const key = mediaLabelKey(kind)
      return key ? media(key as never) : null
    },
  }
}

export function useInboundAlerts(orgId: string): void {
  const { t, mediaLabel } = useNoticeLabels()
  const seen = useRef(new Set<string>())
  const asking = useRef(new Set<string>())
  const bucket = useRef({ second: 0, used: 0 })

  const onChange = useCallback(
    (payload: unknown) => {
      const event = readMessageEvent(payload)
      // 'resubscribed' e o resto: sem aviso (reconexão nunca dispara o que passou).
      if (!event || event.kind !== 'insert') return
      const { row } = event
      const conversationId = typeof row.conversation_id === 'string' ? row.conversation_id : null
      if (
        !shouldNotifyInbound({
          direction: row.direction,
          status: row.status,
          conversationId,
          openConversationId: getOpenConversationId(),
          tabFocused: tabIsFocused(),
        }) ||
        !conversationId
      )
        return
      // O mesmo evento entregue duas vezes não avisa duas vezes.
      if (seen.current.has(row.id)) return
      seen.current.add(row.id)
      if (seen.current.size > SEEN_MAX) seen.current.delete(seen.current.values().next().value!)
      // Uma pergunta por conversa de cada vez: a resposta já traz a última mensagem.
      if (asking.current.has(conversationId)) return
      const second = Math.floor(Date.now() / 1000)
      if (bucket.current.second !== second) bucket.current = { second, used: 0 }
      if (bucket.current.used >= ASK_PER_SECOND) return
      bucket.current.used += 1
      asking.current.add(conversationId)
      void (async () => {
        try {
          const notice = await fetchNotice(orgId, conversationId, row.created_at)
          if (notice === 'skip') return
          // Só `notify === false` cala: rota fora do ar avisa, com texto neutro.
          if (notice && !notice.notify) return
          const neutral = { title: t('newMessage'), body: '' }
          deliverNotice({
            kind: 'message_inbound',
            conversationId,
            title: notice?.title || neutral.title,
            body: notice ? noticeBody(notice.content, mediaLabel(notice.kind)) : '',
            actionLabel: t('open'),
            neutral,
            lockScreen: notice?.lockScreen ?? 'hidden',
            channelName: null,
            colored: notice?.color ?? false,
            prefs: kindPrefs(notice?.me ?? null, orgId, 'message_inbound'),
          })
        } finally {
          asking.current.delete(conversationId)
        }
      })()
    },
    [t, mediaLabel, orgId],
  )

  useRealtimeChannel({
    name: `alerts-messages-${orgId}`,
    postgresChanges: { event: 'INSERT', table: 'messages', filter: `organization_id=eq.${orgId}` },
    onChange,
  })
}
