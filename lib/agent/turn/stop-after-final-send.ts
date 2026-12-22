// Parada do laço depois do envio final (porte do Deskcomm parada-apos-envio.ts, sem o knob): o passo
// só teve envios aceitos, um marcado como final, e nenhum texto do turno anuncia ação que ainda falta.
// O AI SDK chama a condição uma vez ao fim de cada passo; o cursor separa o passo novo.
import { anunciaVerificacaoDeAgenda } from '@/lib/agent/guards/agenda-stall'
import { detectHumanPromise } from '@/lib/agent/guards/human-promise'
import { detectarPromessaDeRetornoDoAssistente } from '@/lib/agent/guards/retorno-do-assistente'
import type { TurnState } from './tools'

/** `made`: chamadas que o modelo fez no passo; a que não executou (argumento inválido) não se perde. */
export function stopAfterFinalSend(state: TurnState): (made?: number) => boolean {
  let calls = state.toolCalls.length
  let sent = state.outbound.length
  return (made) => {
    const step = state.toolCalls.slice(calls)
    const sends = state.outbound.slice(sent)
    calls = state.toolCalls.length
    sent = state.outbound.length
    if (made !== undefined && made !== step.length) return false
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
