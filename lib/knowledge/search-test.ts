// "Testar busca" (porte de app/api/v1/ai/knowledge/busca/route.ts do Deskcomm): faixas de
// semelhança e o teto de buscas por minuto.

/** O corte do agente (migration 0097 do Deskcomm: com 0,72 nenhuma paráfrase passava). */
export const SEARCH_THRESHOLD = 0.4
export const HIGH_SIMILARITY = 0.6

/** "Muito parecido" (≥ 0,60), "Parecido" (0,40 a 0,60); abaixo do corte, nada. */
export function similarityBand(score: number): 'high' | 'medium' | null {
  if (!Number.isFinite(score) || score < SEARCH_THRESHOLD) return null
  return score >= HIGH_SIMILARITY ? 'high' : 'medium'
}

// Valores do Deskcomm.
export const SEARCH_USER_LIMIT = 12
export const SEARCH_ORG_LIMIT = 60
const WINDOW_MS = 60_000

// shortcut: em memória do processo (o app roda num contêiner só); com mais de um, o teto passa a
// valer por contêiner. Subir para uma tabela só se o app for escalado.
const hits = new Map<string, number[]>()

const recent = (key: string, now: number) =>
  (hits.get(key) ?? []).filter((at) => now - at < WINDOW_MS)

/** Registra e libera a busca, ou recusa sem gastar a cota de ninguém. */
export function allowSearch(userId: string, orgId: string, now = Date.now()): boolean {
  const userKey = `u:${orgId}:${userId}`
  const orgKey = `o:${orgId}`
  const user = recent(userKey, now)
  const org = recent(orgKey, now)
  if (user.length >= SEARCH_USER_LIMIT || org.length >= SEARCH_ORG_LIMIT) {
    // Já guarda só o que está na janela (não deixa a lista crescer com recusas).
    keep(userKey, user)
    keep(orgKey, org)
    return false
  }
  keep(userKey, [...user, now])
  keep(orgKey, [...org, now])
  return true
}

// Lista vazia sai do mapa: quem parou de buscar não deixa chave para sempre.
function keep(key: string, list: number[]) {
  if (list.length === 0) hits.delete(key)
  else hits.set(key, list)
}

/** Só para teste. */
export function resetSearchLimits(): void {
  hits.clear()
}
