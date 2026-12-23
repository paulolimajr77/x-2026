// Quem ocupa o rodapé da tela (rodapé de painel, caixa de escrever) informa a própria altura, e o
// aviso no canto sobe acima dela (2.4n, ORDENS 52). É o `--rodape-ocupado` do Deskcomm, aqui medido:
// a variável vale o maior rodapé presente e some quando não há nenhum.
import { useCallback } from 'react'

const heights = new Map<HTMLElement, number>()

function publish() {
  const tallest = Math.max(0, ...heights.values())
  const style = document.documentElement.style
  if (tallest > 0) style.setProperty('--footer-occupied', `${tallest}px`)
  else style.removeProperty('--footer-occupied')
}

/** `ref` para o elemento do rodapé. */
export function useOccupiedFooter() {
  return useCallback((el: HTMLElement | null) => {
    if (!el) return
    const measure = () => {
      heights.set(el, el.offsetHeight)
      publish()
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(el)
    return () => {
      observer?.disconnect()
      heights.delete(el)
      publish()
    }
  }, [])
}
