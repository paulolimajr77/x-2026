'use client'
// "(3) Agenda": o prefixo com as não lidas no título da aba (2.4n, P6). Refeito quando a tela troca
// de título, tirado quando zera, e nunca duplica. O Deskcomm não tem isto (ORDENS 3).
import { useEffect } from 'react'

const PREFIX = /^\(\d+\+?\)\s/

/** "(3) Agenda"; acima de 99, "(99+)". Puro. */
export function withUnreadPrefix(title: string, unread: number): string {
  const base = title.replace(PREFIX, '')
  if (unread <= 0) return base
  return `(${unread > 99 ? '99+' : unread}) ${base}`
}

export function useTitleCount(unread: number): void {
  useEffect(() => {
    const apply = () => {
      const next = withUnreadPrefix(document.title, unread)
      if (next !== document.title) document.title = next
    }
    apply()
    // O Next troca o <title> a cada tela: o prefixo se refaz sozinho.
    const observer = new MutationObserver(apply)
    observer.observe(document.head, { childList: true, subtree: true, characterData: true })
    return () => {
      observer.disconnect()
      document.title = withUnreadPrefix(document.title, 0)
    }
  }, [unread])
}
