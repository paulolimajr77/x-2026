// Job agent_turn com AGENT_TURN_ENABLED desligado: só registra se a IA podia responder e por quê.
import { z } from 'zod'
import { checkEligibility, type TurnSnapshot } from '@/lib/agent/eligibility'
import type { JobHandler } from '@/lib/queue/types'

export type AgentTurnDeps = {
  turnSnapshot(organizationId: string, conversationId: string): Promise<TurnSnapshot | null>
  recordTurnCheck(jobId: number, eligible: boolean, reason: string | null): Promise<void>
  now(): Date
}

const payload = z.strictObject({ conversationId: z.uuid(), triggerMessageId: z.uuid() })

export function createAgentTurnHandler(deps: AgentTurnDeps): JobHandler<z.infer<typeof payload>> {
  return {
    kind: 'agent_turn',
    payload,
    async run(job) {
      // Falha de leitura lança: o job é repetido, nunca tratado como "pode responder".
      const snapshot = await deps.turnSnapshot(job.organizationId, job.payload.conversationId)
      const result = checkEligibility(snapshot, deps.now())
      await deps.recordTurnCheck(job.id, result.eligible, result.eligible ? null : result.reason)
      return { ok: true }
    },
  }
}
