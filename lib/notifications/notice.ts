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
  /** O que aparece fora do app, pela opção da clínica; o padrão é não mostrar nada. */
  lockScreen: LockScreenMode
  /** O som da clínica para o pedido de pessoa; nulo = o do produto. */
  soundUrl: string | null
  assignedBy: string | null
  assignedAt: string | null
  handoffAt: string | null
  now: string
}

/** `null` = rota fora do ar (avisa neutro); `'skip'` = resposta definitiva (outra clínica, sem permissão, sumiu): não avisa. */
export async function fetchNotice(
  orgId: string,
  conversationId: string,
  at: string | null,
): Promise<NoticeData | null | 'skip'> {
  try {
    const query = `?org=${orgId}${at ? `&at=${encodeURIComponent(at)}` : ''}`
    const res = await fetch(`/api/v1/conversations/${conversationId}/notice${query}`, {
      credentials: 'include',
      signal: AbortSignal.timeout(8_000),
    })
    if ([403, 404, 409].includes(res.status)) return 'skip'
    if (!res.ok) return null
    const body = (await res.json()) as { data?: NoticeData }
    return body.data ?? null
  } catch {
    return null
  }
}

export type BadgeCounts = { unread: number; waiting: number }

/** `null` = não deu para ler (o número fica como está); 403 = sem permissão (o número some). */
export async function fetchBadge(orgId: string): Promise<BadgeCounts | null | 'forbidden'> {
  try {
    const res = await fetch(`/api/v1/inbox/badge?org=${orgId}`, {
      credentials: 'include',
      signal: AbortSignal.timeout(8_000),
    })
    if (res.status === 403) return 'forbidden'
    if (!res.ok) return null
    const body = (await res.json()) as { data?: BadgeCounts }
    return body.data ?? null
  } catch {
    return null
  }
}
