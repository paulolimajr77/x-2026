// O evento de `messages` entra no fio sem rede (porte de lib/inbox/mensagem-do-realtime.ts do
// Deskcomm). Puro. A linha do canal é a crua: não traz o nome de quem da equipe escreveu.
import { byCreation, mergeThread } from './merge'
import type { ThreadMessage } from './types'

type Row = Record<string, unknown> & { id: string; created_at: string }
export type MessageEvent = { kind: 'insert' | 'update'; row: Row; at: string }

/** `null` = não é o que se espera (releia). DELETE não se usa: sem REPLICA IDENTITY full ele não é
 *  filtrado por conversa nem por clínica. */
export function readMessageEvent(payload: unknown): MessageEvent | { kind: 'ignore' } | null {
  if (!payload || typeof payload !== 'object') return null
  const e = payload as Record<string, unknown>
  if (typeof e.table === 'string' && e.table !== 'messages') return null
  if (e.eventType === 'DELETE') return { kind: 'ignore' }
  if (e.eventType !== 'INSERT' && e.eventType !== 'UPDATE') return null
  const row = e.new as Partial<Row> | null
  if (typeof row?.id !== 'string' || typeof row.created_at !== 'string') return null
  return {
    kind: e.eventType === 'INSERT' ? 'insert' : 'update',
    row: row as Row,
    at: typeof e.commit_timestamp === 'string' ? e.commit_timestamp : '',
  }
}

const COLUMNS = [
  'direction',
  'author_kind',
  'message_text',
  'media_kind',
  'media_storage_path',
  'media_mime',
  'media_filename',
  'media_expired_at',
  'status',
  'error_code',
  'created_at',
] as const

/** Só o que o evento trouxe: campo ausente não apaga o que a tela tem. */
function fields(row: Row): Partial<ThreadMessage> {
  const out: Record<string, unknown> = {}
  for (const column of COLUMNS) if (row[column] !== undefined) out[column] = row[column]
  if (row.media_meta !== undefined) {
    const meta = row.media_meta as { transcript?: unknown } | null
    out.transcript = typeof meta?.transcript === 'string' ? meta.transcript : null
  }
  return out as Partial<ThreadMessage>
}

/** `event_at`: hora do último evento aplicado, para um atrasado não voltar o estado. */
type Entry = ThreadMessage & { event_at?: string }

export function applyMessageEvent(
  thread: ThreadMessage[],
  { kind, row, at }: MessageEvent,
): { thread: ThreadMessage[]; reload: boolean } {
  const unchanged = { thread, reload: false }
  const old: Entry | undefined = thread.find((m) => m.id === row.id)
  if (old) {
    if (kind === 'insert' || (old.event_at && at < old.event_at)) return unchanged
    const next: Entry = { ...old, ...fields(row), event_at: at }
    return { thread: mergeThread(thread, [next]), reload: false }
  }
  // Rascunho não aparece (inbox_thread também o esconde).
  if (row.status === 'draft') return unchanged
  // Mais antiga que a tela: não está carregada, e é assim que fica.
  if (kind === 'update' && thread[0] && byCreation(row, thread[0]) < 0) return unchanged
  const added = {
    id: row.id,
    author_name: null,
    message_text: null,
    media_kind: 'none',
    transcript: null,
    error_code: null,
    event_kind: null,
    event_detail: null,
    target_name: null,
    ...fields(row),
    event_at: at,
  } as Entry
  return {
    thread: mergeThread(thread, [added]),
    // UPDATE de quem devia estar na tela, ou mensagem da equipe (falta o nome): o servidor sabe.
    reload: kind === 'update' || added.author_kind === 'user',
  }
}

/** A página do servidor pode ser mais velha que o canal: o estado que veio por evento fica, e quem
 *  o corrige é a releitura de segurança. */
export function keepLive(current: ThreadMessage[], fresh: ThreadMessage[]): ThreadMessage[] {
  const live = new Map<string, Entry>(current.map((m) => [m.id, m]))
  return fresh.map((m) => {
    const old = live.get(m.id)
    if (!old?.event_at) return m
    const kept: Entry = {
      ...m,
      status: old.status,
      error_code: old.error_code,
      event_at: old.event_at,
    }
    return kept
  })
}
