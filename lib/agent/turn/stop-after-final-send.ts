// Parada do laço depois do envio final (porte do Deskcomm parada-apos-envio.ts, sem o knob): o passo
// só teve envios aceitos, um marcado como final, e nenhum texto do turno anuncia ação que ainda falta.
// O AI SDK chama a condição uma vez ao fim de cada passo; o cursor separa o passo novo.
import { anunciaVerificacaoDeAgenda } from '@/lib/agent/guards/agenda-stall'
import { detectHumanPromise } from '@/lib/agent/guards/human-promise'
import { detectarPromessaDeRetornoDoAssistente } from '@/lib/agent/guards/retorno-do-assistente'
import type { TurnState } from './tools'

export function stopAfterFinalSend(state: TurnState): () => boolean {
  let calls = 0
  let sent = 0
  return () => {
    const step = state.toolCalls.slice(calls)
    const sends = state.outbound.slice(sent)
    calls = state.toolCalls.length
    sent = state.outbound.length
    if (step.length === 0 || !step.every((c) => c.name === 'send_message' && c.ok)) return false
    if (!sends.some((s) => s.final)) return false
    return !state.outbound.some(
      ({ text }) =>
        anunciaVerificacaoDeAgenda(text) ||
        (!state.handoff && detectHumanPromise(text)) ||
        detectarPromessaDeRetornoDoAssistente(text),
    )
  }
}
