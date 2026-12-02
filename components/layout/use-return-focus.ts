'use client'
import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'

type Handoff = { opener: HTMLElement | null; replaced: RefObject<boolean> }

// O painel ou a janela que acabou de sair, durante a mesma atualização da tela.
let handoff: Handoff | null = null

/**
 * Devolve o foco a quem abriu um painel ou janela controlados por estado (sem o "Trigger" do
 * Radix). Quando uma janela substitui outra na mesma atualização (ex.: pergunta de descarte), a
 * nova herda quem abriu a primeira, e a que saiu não mexe mais no foco: ele já é da nova.
 * Usar o retorno em `onCloseAutoFocus`.
 */
export function useReturnFocus(open: boolean) {
  const openerRef = useRef<HTMLElement | null>(null)
  const replacedRef = useRef(false)

  // Efeito de layout: roda antes de o Radix mover o foco para dentro.
  useLayoutEffect(() => {
    if (!open) return
    const previous = handoff
    // A própria peça volta aqui quando o React repete o efeito (modo estrito): não é troca.
    if (previous && previous.replaced !== replacedRef) previous.replaced.current = true
    replacedRef.current = false
    openerRef.current = previous ? previous.opener : (document.activeElement as HTMLElement | null)
    return () => {
      handoff = { opener: openerRef.current, replaced: replacedRef }
      queueMicrotask(() => {
        handoff = null
      })
    }
  }, [open])

  return useCallback((event: Event) => {
    event.preventDefault()
    if (!replacedRef.current) openerRef.current?.focus()
  }, [])
}
