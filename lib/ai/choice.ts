// Qual IA cada uso roda: decisão pura, usada pelo resolve.ts e pela tela (o SQL só lista os
// candidatos).
import type { AiProvider } from './catalog'
import { POINTS, type AiPoint } from './points'

export type AiSource = 'included' | 'own'
export type AiOrigin = 'agent' | 'point' | 'default' // 'agent' só em chave própria
export type Candidate = {
  source: AiSource
  origin: AiOrigin
  credentialId: string
  provider: AiProvider
  model: string
  enabled: boolean
  validated: boolean
}
export type OriginLabel =
  'point' | 'orgDefault' | 'included' | 'includedByPlatform' | 'attention' | 'moduleOff'

/** Um degrau por fonte, na ordem em que se tenta; `chosen` é o primeiro pronto. */
export function decidePoint<C extends Candidate>(input: {
  point: AiPoint
  moduleOn: boolean
  ownKeysFirst: boolean
  candidates: C[]
}) {
  type Step = C & { ready: boolean }
  const result = (label: OriginLabel, chosen: Step | null, steps: Step[]) => ({
    label,
    chosen,
    steps,
  })
  if (!input.moduleOn) return result('moduleOff', null, [])

  const order: AiSource[] = input.ownKeysFirst ? ['own', 'included'] : ['included', 'own']
  const steps = order.flatMap((source): Step[] => {
    const mine = input.candidates.filter((c) => c.source === source)
    // O modelo padrão é de conversa: uso especialista só vale com escolha própria.
    const hit =
      mine.find((c) => c.origin === 'agent') ??
      mine.find((c) => c.origin === 'point') ??
      (POINTS[input.point].specialist ? undefined : mine.find((c) => c.origin === 'default'))
    return hit ? [{ ...hit, ready: hit.enabled && hit.validated }] : []
  })

  const chosen = steps.find((s) => s.ready)
  if (!chosen) return result('attention', null, steps)
  const byPoint = chosen.origin !== 'default'
  if (chosen.source === 'own') return result(byPoint ? 'point' : 'orgDefault', chosen, steps)
  return result(byPoint ? 'includedByPlatform' : 'included', chosen, steps)
}

/** Onde cada chave é usada (linhas de ai_credential_uses). */
export function usesByCredential(
  rows: { credential_id: string; use: string }[],
): Map<string, string[]> {
  const uses = new Map<string, string[]>()
  for (const { credential_id, use } of rows) {
    uses.set(credential_id, [...(uses.get(credential_id) ?? []), use])
  }
  return uses
}
