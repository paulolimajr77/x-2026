// Tipos e constantes da caixa de entrada. Módulo puro (servidor e navegador).
import type { Database } from '@/lib/supabase/database.types'

type Fn = Database['public']['Functions']

/**
 * `handoff_at` e `internal_changed_at` não vêm das funções da caixa: o servidor completa
 * (lib/inbox/read.ts). O segundo é o carimbo de "contato interno" mexido: o Realtime só vê a
 * conversa, não o contato.
 */
export type InboxRow = Fn['inbox_list']['Returns'][number] & {
  handoff_at: string | null
  internal_changed_at: string | null
}
export type ThreadMessage = Fn['inbox_thread']['Returns'][number]

export type EventKind =
  | 'claimed'
  | 'transferred'
  | 'released'
  | 'ai_paused'
  | 'ai_resumed'
  | 'ai_handoff'
  | 'closed'
  | 'reopened'

/** Linha de evento do fio: sem direção, autor, texto nem estado de envio (os tipos gerados mentem). */
export type ThreadEvent = {
  id: string
  created_at: string
  event_kind: EventKind
  author_name: string | null
  target_name: string | null
}

export const isEvent = (m: ThreadMessage): m is ThreadMessage & ThreadEvent => !!m.event_kind

/** Na ordem das fichas do desenho B6; os de IA só com o módulo. */
export const INBOX_FILTERS = [
  'all',
  'mine',
  'unassigned',
  'waiting_human',
  'ai_paused',
  'no_patient',
] as const
export type InboxFilter = (typeof INBOX_FILTERS)[number]
export const AI_FILTERS: readonly InboxFilter[] = ['waiting_human', 'ai_paused']

/** Quem pode receber uma conversa (conversation_assignees); sem perfil o nome vem nulo. */
export type Assignee = { user_id: string; name: string | null }

export type InboxCounts = Record<InboxFilter, number>

export type InboxQuery = {
  filter: InboxFilter
  channelId: string | null
  search: string
}

export const INBOX_PAGE = 50

export type InboxChannel = { id: string; name: string }
