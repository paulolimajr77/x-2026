// O que a rota de aviso devolve e como o navegador a lê. Falha da rota = `null`: quem chama avisa
// com texto neutro, sem nome nem texto fora do app (ER-87: um aviso a mais incomoda, um a menos
// deixa o paciente sem resposta).
import type { LockScreenMode } from './lock-screen'

export type NoticeData = {
  notify: boolean
  me: string
  title: string
  content: string | null
  kind: string | null
  channel: string
  color: boolean
  /** O que aparece fora do app. A opção da clínica entra no PR B; o padrão é não mostrar nada. */
  lockScreen: LockScreenMode
  assignedBy: string | null
  assignedAt: string | null
  handoffAt: string | null
  now: string
}

export async function fetchNotice(
  conversationId: string,
  at: string | null,
): Promise<NoticeData | null> {
  try {
    const query = at ? `?at=${encodeURIComponent(at)}` : ''
    const res = await fetch(`/api/v1/conversations/${conversationId}/notice${query}`, {
      credentials: 'include',
    })
    if (!res.ok) return null
    const body = (await res.json()) as { data?: NoticeData }
    return body.data ?? null
  } catch {
    return null
  }
}

export type BadgeCounts = { unread: number; waiting: number }

/** `null` = não deu para ler (o número fica como está); 403 = sem permissão (o número some). */
export async function fetchBadge(): Promise<BadgeCounts | null | 'forbidden'> {
  try {
    const res = await fetch('/api/v1/inbox/badge', { credentials: 'include' })
    if (res.status === 403) return 'forbidden'
    if (!res.ok) return null
    const body = (await res.json()) as { data?: BadgeCounts }
    return body.data ?? null
  } catch {
    return null
  }
}
