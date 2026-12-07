// Packs prontos de um serviço de pacote (tarefa 1.10c): N sessões por um valor fechado. Puro, em
// centavos. As mesmas regras valem no banco (public.service_packs): até 10 ativos, nunca acima de
// avulso x sessões, sessões de 2 a 999 sem repetir.
import type { PackageQuote } from './pricing'

export type ServicePack = {
  id: string
  sessions: number
  totalCents: number
  active: boolean
  sort: number
}

export const MAX_ACTIVE_PACKS = 10
export const PACK_SESSIONS_MIN = 2
export const PACK_SESSIONS_MAX = 999

export type PackIssueCode =
  | 'pack_above_full_price'
  | 'pack_duplicate_sessions'
  | 'pack_invalid_sessions'
  | 'pack_invalid_total'
  | 'too_many_packs'

export type PackIssue = { index: number; code: PackIssueCode }

/** Os ligados, na ordem escolhida pela clínica. */
export function activePacks<T extends Pick<ServicePack, 'active' | 'sort' | 'sessions'>>(
  packs: readonly T[],
): T[] {
  return packs.filter((p) => p.active).sort((a, b) => a.sort - b.sort || a.sessions - b.sessions)
}

/** Cheio = avulso x sessões; total = o valor do pack. */
export function packQuote(
  service: { singlePriceCents: number },
  pack: Pick<ServicePack, 'sessions' | 'totalCents'>,
): PackageQuote {
  const fullCents = service.singlePriceCents * pack.sessions
  return {
    fullCents,
    discountCents: fullCents - pack.totalCents,
    totalCents: pack.totalCents,
    unitCents: Math.floor(pack.totalCents / pack.sessions),
  }
}

/** Problemas da lista do editor, um por linha (o primeiro que valer). */
export function packIssues(
  singlePriceCents: number,
  packs: readonly Pick<ServicePack, 'sessions' | 'totalCents' | 'active'>[],
): PackIssue[] {
  const issues: PackIssue[] = []
  const seen = new Set<number>()
  let activeCount = 0
  packs.forEach((p, index) => {
    const validSessions =
      Number.isInteger(p.sessions) &&
      p.sessions >= PACK_SESSIONS_MIN &&
      p.sessions <= PACK_SESSIONS_MAX
    let code: PackIssueCode | null = null
    if (!validSessions) code = 'pack_invalid_sessions'
    else if (seen.has(p.sessions)) code = 'pack_duplicate_sessions'
    else if (p.active && (!Number.isInteger(p.totalCents) || p.totalCents <= 0))
      code = 'pack_invalid_total'
    else if (p.active && p.totalCents > singlePriceCents * p.sessions)
      code = 'pack_above_full_price'
    // O banco recebe a lista inteira (ligados e desligados) e recusa mais de 10 itens.
    else if (index >= MAX_ACTIVE_PACKS || (p.active && activeCount >= MAX_ACTIVE_PACKS))
      code = 'too_many_packs'
    if (validSessions) seen.add(p.sessions)
    if (p.active && !code) activeCount += 1
    if (code) issues.push({ index, code })
  })
  return issues
}
