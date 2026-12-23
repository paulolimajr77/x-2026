// O pedido de pessoa é lido ANTES do modelo (porte do Deskcomm portoes/pedidos-do-cliente.ts).
import { detectHumanHandoffRequest, ehRespostaDeRobo } from '@/lib/agent/guards/human-handoff'
import type { TurnContext } from './contract'

/** Alguma mensagem do paciente ainda sem resposta pede uma pessoa (menu e robô não contam). */
export function patientAsksPerson(messages: TurnContext['messages']): boolean {
  const answeredAt = messages.findLastIndex((m) => m.from === 'agent' || m.from === 'team')
  return messages
    .slice(answeredAt + 1)
    .some(
      (m) => m.from === 'patient' && detectHumanHandoffRequest(m.text) && !ehRespostaDeRobo(m.text),
    )
}
