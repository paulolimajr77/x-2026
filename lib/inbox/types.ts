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
/** O que a IA tentou enviar e qual trava barrou (só em `ai_veto`). */
export type VetoDetail = { gate: string; text: string }

/** `event_detail` chega como json do banco; lib/inbox/read.ts o valida e o estreita. */
export type ThreadMessage = Omit<
  Fn['inbox_thread']['Returns'][number],
  'event_detail' | 'media_storage_path' | 'media_mime' | 'media_filename' | 'media_expired_at'
> & {
  event_detail: VetoDetail | null
  /** A mídia guardada (2.1r); nulos até o arquivo chegar ao bucket. Opcionais: eventos de IA e linhas
   *  do Realtime não os trazem. */
  media_storage_path?: string | null
  media_mime?: string | null
  media_filename?: string | null
  media_expired_at?: string | null
}

export const vetoDetailOf = (v: unknown): VetoDetail | null => {
  if (!v || typeof v !== 'object') return null
  const { gate, text } = v as Record<string, unknown>
  return typeof gate === 'string' && typeof text === 'string' ? { gate, text } : null
}

export type EventKind =
  | 'ai_veto'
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
  event_detail: VetoDetail | null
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
