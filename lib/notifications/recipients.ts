// QUEM RECEBE o aviso de uma conversa (Deskcomm ER-86 e ER-87), puro. Os fatos vêm de
// public.conversation_notice_facts. "A IA conduzindo" usa a MESMA pickAgent e a MESMA
// checkEligibility do worker: nunca uma cópia da regra.
import { checkEligibility, type TurnSnapshot } from '@/lib/agent/eligibility'
import type { AgentCandidate } from '@/lib/agent/turn/contract'
import { pickAgent } from '@/lib/agent/turn/pick-agent'

export type NoticeFacts = {
  me: string
  snapshot: TurnSnapshot | null
  /** Só a regra de quando entra: o prompt do agente nunca sai do banco por aqui. */
  agents: {
    agentId: string
    versionId: string
    priority: number
    channelIds: string[]
    config: { trigger_config: AgentCandidate['config']['trigger_config'] }
  }[]
  channelId: string
  contact: { candidates: unknown[]; originChannelId: string | null }
  lastAgentId: string | null
  meIsAdmin: boolean
  meIsChannelResponsible: boolean
  channelResponsibles: number
  shownName: string | null
  channelName: string | null
  preview: string | null
  previewKind: string | null
  assignedBy: string | null
  assignedAt: string | null
  /** As opções da clínica (PR B); ausentes = o padrão de fábrica. */
  options?: { lockScreen?: unknown; channelColor?: unknown; soundId?: unknown } | null
  now: string
}

/** Há agente automático, publicado e não pausado no número, e a elegibilidade do worker diz sim. */
export function aiIsLeading(facts: NoticeFacts, now: Date): boolean {
  const agent = pickAgent({
    channelId: facts.channelId,
    contact: facts.contact,
    lastAgentId: facts.lastAgentId,
    agents: facts.agents,
  })
  if (!agent) return false
  return checkEligibility(facts.snapshot, now, agent.config.trigger_config).eligible
}

export function decideNotice(facts: NoticeFacts, now: Date): boolean {
  // 1. Com responsável: só ele e os administradores.
  const assigned = facts.snapshot?.assignedUserId ?? null
  if (assigned) return assigned === facts.me || facts.meIsAdmin
  // 2. Sem responsável e a IA conduzindo: ninguém.
  if (aiIsLeading(facts, now)) return false
  // 3. A IA fora: os responsáveis do canal; lista vazia = todos com conversations_view.
  if (facts.channelResponsibles > 0) return facts.meIsChannelResponsible
  return true
}
