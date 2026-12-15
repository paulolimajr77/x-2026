'use client'
// A própria conversa aberta em tempo real: quem cuida dela muda sem mensagem nova. Todo gesto que
// grava evento (conversation_events, fora da publicação) faz UPDATE nesta linha.
import { useRealtimeChannel } from '@/hooks/realtime/useRealtimeChannel'
import { rowCommandChanged } from '@/lib/inbox/realtime-list'
import type { InboxRow } from '@/lib/inbox/types'

export function useConversationRowRealtime(row: InboxRow, onChange: () => void) {
  useRealtimeChannel({
    name: `conversation-${row.id}`,
    postgresChanges: { event: 'UPDATE', table: 'conversations', filter: `id=eq.${row.id}` },
    onChange: (payload) => {
      if (rowCommandChanged(row, payload)) onChange()
    },
  })
}
