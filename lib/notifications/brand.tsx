// A faixa e o ícone do canal no aviso (porte de marca-do-aviso.tsx do Deskcomm). Hoje só WhatsApp.
// A cor nunca é o único sinal: o nome do canal vai em texto no corpo e para leitor de tela.
import { MessageCircle } from 'lucide-react'
import { createElement, type CSSProperties, type ReactNode } from 'react'

const CHANNEL_COLOR = '#1f9d55'
const NEUTRAL_COLOR = 'var(--border)'

/** `colored: false` = a clínica desligou a cor: o ícone fica, a faixa vira a borda neutra. */
export function noticeAccessories(
  colored: boolean,
  channelName: string | null,
): { icon: ReactNode; style: CSSProperties } {
  const color = colored ? CHANNEL_COLOR : NEUTRAL_COLOR
  return {
    icon: createElement(
      'span',
      { className: 'inline-flex items-center', style: { color }, title: channelName ?? undefined },
      createElement(MessageCircle, { size: 18, 'aria-hidden': true }),
    ),
    // Inline: o CSS do sonner não é camadado e perderia para um utilitário de classe.
    style: { borderLeft: `3px solid ${color}` },
  }
}
