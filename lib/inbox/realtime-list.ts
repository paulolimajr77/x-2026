// O UPDATE de uma conversa entra na linha que já está na tela (porte de
// lib/inbox/atualizacao-da-lista.ts do Deskcomm). Puro.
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
  // Fora da lista (pode ter entrado no filtro) ou busca digitada: não se julga aqui.
  if (!next || !old || query.search.trim()) return null
  const last = (next.last_message_at ?? next.created_at) as string
  if (
    // Muda a posição.
    Date.parse(last) !== Date.parse(old.last_message_at) ||
    // Muda o que o servidor deriva: nome do responsável, nome da linha, canal.
    (next.assigned_user_id ?? null) !== (old.assignee_id ?? null) ||
    (next.subject_patient_id ?? null) !== (old.subject_patient_id ?? null) ||
    next.channel_id !== old.channel_id
  )
    return null
  const until = next.ai_paused_until as string | null | undefined
  const merged: InboxRow = {
    ...old,
    status: (next.status as string | undefined) ?? old.status,
    unread_count: (next.unread_count as number | undefined) ?? old.unread_count,
    ai_paused: next.ai_paused_indefinitely === true || (!!until && Date.parse(until) > Date.now()),
  }
  return rows.map((r) => (r === old ? merged : r))
}
