// Que agente responde esta conversa: número, público e origem; o do último turno tem preferência.
import type { AgentCandidate, TurnContext } from './contract'

export function pickAgent(context: TurnContext): AgentCandidate | null {
  const { candidates, originChannelId } = context.contact
  const fits = context.agents.filter(({ channelIds, config }) => {
    if (channelIds.length > 0 && !channelIds.includes(context.channelId)) return false
    const {
      audience,
      origin_channel_ids: only = [],
      exclude_origin_channel_ids: never = [],
    } = config.trigger_config
    if (audience === 'patients' && candidates.length === 0) return false
    if (audience === 'unknown' && candidates.length > 0) return false
    // A exclusão vence a lista.
    if (originChannelId && never.includes(originChannelId)) return false
    return only.length === 0 || (originChannelId !== null && only.includes(originChannelId))
  })
  const last = fits.find((a) => a.agentId === context.lastAgentId)
  // Ligado ao número vence genérico; depois, a maior prioridade.
  const ranked = [...fits].sort(
    (a, b) =>
      Number(b.channelIds.length > 0) - Number(a.channelIds.length > 0) || b.priority - a.priority,
  )
  return last ?? ranked[0] ?? null
}
