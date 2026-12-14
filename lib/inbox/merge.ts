// Juntar o que o servidor trouxe no que já está na tela. Puro (porte de
// lib/inbox/atualizacao-da-lista.ts do Deskcomm: lá o evento vem do realtime; aqui a tela pergunta
// a cada 5 s e o servidor devolve a primeira página já filtrada).

type ListRow = { id: string; last_message_at: string }

/**
 * @param fresh primeira página nova (já no filtro)
 * @param changed conversas que mudaram desde a última pergunta
 * @param full a primeira página veio cheia (há mais antigas, que a tela pode já ter carregado)
 */
export function mergeChanges<T extends ListRow>(
  current: T[],
  fresh: T[],
  changed: string[],
  full: boolean,
): T[] {
  const freshIds = new Set(fresh.map((r) => r.id))
  const oldest = fresh.at(-1)?.last_message_at ?? ''
  // Antigas já carregadas ficam; quem mudou e não voltou saiu do filtro (ou foi para o topo).
  const kept = full
    ? current.filter(
        (r) => !freshIds.has(r.id) && !changed.includes(r.id) && r.last_message_at < oldest,
      )
    : []
  return [...fresh, ...kept].sort(
    (a, b) =>
      Date.parse(b.last_message_at) - Date.parse(a.last_message_at) || a.id.localeCompare(b.id),
  )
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
