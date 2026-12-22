'use client'
// Qual conversa está aberta na tela, para não avisar do que a pessoa já está lendo (porte de
// OpenConversationContext do Deskcomm). Quem escuta mora na casca (ancestral da caixa), então o
// valor fica num módulo, lido na hora do evento.
import { useEffect } from 'react'

const open = new Map<symbol, string>()

export function getOpenConversationId(): string | null {
  return [...open.values()].at(-1) ?? null
}

/** Quem mostra uma conversa a registra enquanto ela está na tela. */
export function usePublishOpenConversation(conversationId: string | null): void {
  useEffect(() => {
    const owner = Symbol('open-conversation')
    if (conversationId) open.set(owner, conversationId)
    return () => {
      open.delete(owner)
    }
  }, [conversationId])
}
