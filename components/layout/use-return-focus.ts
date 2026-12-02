'use client'
import { useCallback, useLayoutEffect, useRef } from 'react'

// Quem abriu o painel ou a janela que acabou de sair, durante a mesma atualização da tela.
let handoff: HTMLElement | null = null

/**
 * Devolve o foco a quem abriu um painel ou janela controlados por estado (sem o "Trigger" do
 * Radix). Quando uma janela substitui outra na mesma atualização (ex.: pergunta de descarte), a
 * nova herda quem abriu a primeira. Usar o retorno em `onCloseAutoFocus`.
 */
export function useReturnFocus(open: boolean) {
  const openerRef = useRef<HTMLElement | null>(null)

  // Efeito de layout: roda antes de o Radix mover o foco para dentro.
  useLayoutEffect(() => {
    if (!open) return
    openerRef.current = handoff ?? (document.activeElement as HTMLElement | null)
    return () => {
      handoff = openerRef.current
      queueMicrotask(() => {
        handoff = null
      })
    }
  }, [open])

  return useCallback((event: Event) => {
    event.preventDefault()
    openerRef.current?.focus()
  }, [])
}
