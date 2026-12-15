// O UPDATE de uma conversa entra na linha que já está na tela (porte de
// lib/inbox/atualizacao-da-lista.ts do Deskcomm). Puro.
import { sameInstant } from './command'
import type { InboxQuery, InboxRow } from './types'

/** A lista com o evento aplicado, ou `null` quando só o servidor sabe responder (releia). */
export function applyConversationEvent(
  rows: InboxRow[],
  query: InboxQuery,
  payload: unknown,
): InboxRow[] | null {
  if (!payload || typeof payload !== 'object') return null
  const e = payload as Record<string, unknown>
  // Sem filtro no DELETE: chega o de qualquer clínica, e o app não apaga conversa.
  if (e.eventType === 'DELETE') return rows
  if (e.eventType !== 'UPDATE') return null
  if (typeof e.table === 'string' && e.table !== 'conversations') return null
  const next = e.new as Record<string, unknown> | null
  const old = rows.find((r) => r.id === next?.id)
  // Fora da lista (pode ter entrado no filtro) ou busca digitada: não se julga aqui. Nos filtros de
  // pausa e de espera qualquer mudança pode tirar a linha.
  if (!next || !old || query.search.trim()) return null
  if (query.filter === 'waiting_human' || query.filter === 'ai_paused') return null
  const last = (next.last_message_at ?? next.created_at) as string
  if (
    // Muda a posição.
    Date.parse(last) !== Date.parse(old.last_message_at) ||
    // Muda o que o servidor deriva: nome do responsável, nome da linha, canal.
    (next.assigned_user_id ?? null) !== (old.assignee_id ?? null) ||
    (next.subject_patient_id ?? null) !== (old.subject_patient_id ?? null) ||
    next.channel_id !== old.channel_id ||
    // Muda o que o servidor deriva da pausa e do pedido de pessoa (selos, filtros e contagens).
    next.ai_paused_indefinitely !== old.ai_paused_indefinitely ||
    !sameInstant(next.ai_paused_until as string | null, old.ai_paused_until) ||
    !sameInstant(next.handoff_at as string | null, old.handoff_at) ||
    // Contato interno marcado ou desmarcado (a marca mora no contato; a conversa só leva o carimbo).
    !sameInstant(next.internal_changed_at as string | null, old.internal_changed_at)
  )
    return null
  const merged: InboxRow = {
    ...old,
    status: (next.status as string | undefined) ?? old.status,
    unread_count: (next.unread_count as number | undefined) ?? old.unread_count,
  }
  return rows.map((r) => (r === old ? merged : r))
}

/** O UPDATE da conversa aberta muda quem cuida dela? A volta do canal (sem linha) também relê. */
export function rowCommandChanged(row: InboxRow, payload: unknown): boolean {
  const next = (payload as { new?: Record<string, unknown> } | null)?.new
  if (!next) return true
  return (
    (next.assigned_user_id ?? null) !== (row.assignee_id ?? null) ||
    next.status !== row.status ||
    next.ai_paused_indefinitely !== row.ai_paused_indefinitely ||
    !sameInstant(next.ai_paused_until as string | null, row.ai_paused_until) ||
    !sameInstant(next.handoff_at as string | null, row.handoff_at) ||
    !sameInstant(next.internal_changed_at as string | null, row.internal_changed_at)
  )
}
