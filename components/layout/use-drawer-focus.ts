'use client'
import { useCallback, useRef } from 'react'

/** Área de conteúdo da casca: recebe o foco quando quem abriu a gaveta deixou de existir. */
export const CONTENT_ID = 'app-content'

/**
 * Foco das gavetas (menu e submenu de Configurações), abertas por estado. `remember` guarda quem
 * abriu; `restore` vai em `onCloseAutoFocus` e devolve o foco a ele. Se a janela mudou de tamanho
 * e o botão ficou escondido, o foco vai para o conteúdo, e não se perde no <body>.
 */
export function useDrawerFocus() {
  const openerRef = useRef<HTMLElement | null>(null)

  const remember = useCallback(() => {
    openerRef.current = document.activeElement as HTMLElement | null
  }, [])

  const restore = useCallback((event: Event) => {
    event.preventDefault()
    const opener = openerRef.current
    if (opener?.isConnected && opener.getClientRects().length > 0) opener.focus()
    else document.getElementById(CONTENT_ID)?.focus({ preventScroll: true })
  }, [])

  return { remember, restore }
}
