'use client'
// Clique no aviso do navegador: o service worker manda `notify-open` quando a aba não navega sozinha.
import { useEffect } from 'react'

export function useNotifyOpenFromServiceWorker(): void {
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.serviceWorker) return
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; href?: unknown } | null
      if (data?.type !== 'notify-open' || typeof data.href !== 'string') return
      // Só o próprio site: um endereço de fora nunca é aberto por aqui.
      try {
        if (new URL(data.href, window.location.origin).origin !== window.location.origin) return
      } catch {
        return
      }
      window.location.assign(data.href)
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage)
  }, [])
}
