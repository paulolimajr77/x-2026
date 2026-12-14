// Tipos e constantes da caixa de entrada. Módulo puro (servidor e navegador).
import type { Database } from '@/lib/supabase/database.types'

type Fn = Database['public']['Functions']

export type InboxRow = Fn['inbox_list']['Returns'][number]
export type ThreadMessage = Fn['inbox_thread']['Returns'][number]

export const INBOX_FILTERS = ['all', 'mine', 'unassigned', 'no_patient'] as const
export type InboxFilter = (typeof INBOX_FILTERS)[number]

export type InboxCounts = Record<InboxFilter, number>

export type InboxQuery = {
  filter: InboxFilter
  channelId: string | null
  search: string
}

export const INBOX_PAGE = 50

export type InboxChannel = { id: string; name: string }
