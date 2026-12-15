// Juntar o que o servidor trouxe no que já está na tela. Puro. O evento do Realtime entra por
// realtime-list.ts e realtime-message.ts.

/**
 * Relê página a página até cobrir o que a tela já tinha (quem carregou mais não perde): `until` é
 * a quantidade de linhas, ou diz se a última lida já alcançou o fim da tela. `page` devolve null quando a leitura falha: aí nada muda na tela. `cursor` diz por onde
 * a página seguinte começa.
 */
export async function loadPages<T extends { id: string }>(
  page: (before: string | null) => Promise<T[] | null>,
  until: number | ((last: T) => boolean),
  size: number,
  cursor: (row: T) => string = (row) => (row as T & { last_message_at: string }).last_message_at,
): Promise<{ rows: T[]; more: boolean } | null> {
  const byId = new Map<string, T>()
  let before: string | null = null
  for (;;) {
    const rows: T[] | null = await page(before)
    if (!rows) return null
    for (const row of rows) byId.set(row.id, row)
    const more = rows.length === size
    const covered =
      more && (typeof until === 'number' ? byId.size >= until : until(rows[rows.length - 1]))
    if (!more || covered) return { rows: [...byId.values()], more }
    before = cursor(rows[rows.length - 1])
  }
}

/** De quem são a ficha e os atendimentos do cartão: só alguém que a pessoa vê. */
export function pickFocus(
  candidates: { id: string; relation: string }[],
  subjectId: string | null,
): string | null {
  const found =
    candidates.find((c) => c.id === subjectId) ??
    candidates.find((c) => c.relation !== 'dependent') ??
    candidates[0]
  return found?.id ?? null
}

/** Ordem do fio. Os microssegundos se perdem no Date: empate é resolvido no texto do banco. */
export function byCreation(
  a: { id: string; created_at: string },
  b: { id: string; created_at: string },
): number {
  const ms = Date.parse(a.created_at) - Date.parse(b.created_at)
  if (ms !== 0) return ms
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1
  return a.id.localeCompare(b.id)
}

/** Mensagens da conversa aberta: as novas substituem pelo id, as antigas carregadas ficam. */
export function mergeThread<T extends { id: string; created_at: string }>(
  current: T[],
  fresh: T[],
): T[] {
  const byId = new Map(current.map((m) => [m.id, m]))
  for (const m of fresh) byId.set(m.id, m)
  return [...byId.values()].sort(byCreation)
}

/**
 * Página mais nova cheia e sem nada em comum com a tela = há um buraco no meio (aba parada por
 * muito tempo): recomeça dela, e "Carregar antigas" volta a alcançar o resto.
 */
export function mergeNewest<T extends { id: string; created_at: string }>(
  current: T[],
  fresh: T[],
  size: number,
): { all: T[]; reset: boolean } {
  const known = new Set(current.map((m) => m.id))
  const reset = current.length > 0 && fresh.length === size && !fresh.some((m) => known.has(m.id))
  return { all: mergeThread(reset ? [] : current, fresh), reset }
}

/** Por que não se oferece repetir (retry_message recusa igual); null = pode repetir. */
export function noRetryReason(
  errorCode: string | null,
  text: string | null,
): 'maybeSent' | 'numberRestricted' | null {
  // Cada nova tentativa conta contra o número.
  if (errorCode === 'number_restricted') return 'numberRestricted'
  if (['partial_send', 'send_interrupted', 'send_unconfirmed'].includes(errorCode ?? ''))
    return 'maybeSent'
  // Parágrafos saem em várias bolhas, e o erro do provedor é só o da última.
  return errorCode === 'provider_error' && /\n\s*\n/.test(text ?? '') ? 'maybeSent' : null
}

const MEDIA = ['image', 'audio', 'video', 'document', 'sticker', 'location', 'contact', 'other']

/** Chave de inbox.media.* do tipo de mídia; null quando é só texto. */
export function mediaLabelKey(kind: string | null | undefined): string | null {
  if (!kind || kind === 'none') return null
  return `media.${MEDIA.includes(kind) ? kind : 'other'}`
}
