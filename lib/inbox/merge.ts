// Juntar o que o servidor trouxe no que já está na tela. Puro (porte de
// lib/inbox/atualizacao-da-lista.ts do Deskcomm: lá o evento vem do realtime e o cliente julga o
// filtro; aqui a tela pergunta a cada 5 s e relê do servidor, que já devolve filtrado).

type ListRow = { id: string; last_message_at: string }

/**
 * Relê a lista até cobrir as `atLeast` linhas que a tela já tinha (quem carregou mais não as
 * perde). `page` devolve null quando a leitura falha: aí nada muda na tela.
 */
export async function loadPages<T extends ListRow>(
  page: (before: string | null) => Promise<T[] | null>,
  atLeast: number,
  size: number,
): Promise<{ rows: T[]; more: boolean } | null> {
  const byId = new Map<string, T>()
  let before: string | null = null
  for (;;) {
    const rows: T[] | null = await page(before)
    if (!rows) return null
    for (const row of rows) byId.set(row.id, row)
    const more = rows.length === size
    if (!more || byId.size >= atLeast) return { rows: [...byId.values()], more }
    before = rows[rows.length - 1].last_message_at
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

/** Mensagens da conversa aberta: as novas substituem pelo id, as antigas carregadas ficam. */
export function mergeThread<T extends { id: string; created_at: string }>(
  current: T[],
  fresh: T[],
): T[] {
  const byId = new Map(current.map((m) => [m.id, m]))
  for (const m of fresh) byId.set(m.id, m)
  return [...byId.values()].sort(
    (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id),
  )
}

const MEDIA = ['image', 'audio', 'video', 'document', 'sticker', 'location', 'contact', 'other']

/** Chave de inbox.media.* do tipo de mídia; null quando é só texto. */
export function mediaLabelKey(kind: string | null | undefined): string | null {
  if (!kind || kind === 'none') return null
  return `media.${MEDIA.includes(kind) ? kind : 'other'}`
}
