// "Digitando…" no WhatsApp, pelo mesmo destino do envio. Porte de lib/messaging/presenca.ts do
// Deskcomm: quem decide QUANDO é o envio. Só o que a IA ou a automação manda mostra, e só com o
// indicador do agente ligado; mensagem de pessoa da equipe não. É enfeite: falha não segura nada.
import type { Address, ChannelAdapter, ChannelRuntime } from './types'

export function createTyping(
  adapter: ChannelAdapter | undefined,
  message: { authorKind: string; typingIndicator: boolean },
) {
  const show = message.authorKind !== 'user' && message.typingIndicator
  return async (runtime: ChannelRuntime, to: Address, on: boolean): Promise<void> => {
    if (show) await adapter?.setTyping?.(runtime, to, on)?.catch(() => {})
  }
}
