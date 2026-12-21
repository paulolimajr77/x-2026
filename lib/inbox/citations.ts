// Citações da resposta da IA (2.12e PR B). O banco guarda `[{material, text, similarity?}]` no traço
// do turno; o fio devolve o JSON cru e aqui vira lista tipada, ignorando o que não tem forma.
import type { Citation } from '@/lib/agent/turn/contract'

export function citationsOf(raw: unknown): Citation[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const { material, text } = item as Record<string, unknown>
    if (typeof material !== 'string' || typeof text !== 'string') return []
    return material.trim() && text.trim() ? [{ material, text }] : []
  })
}
