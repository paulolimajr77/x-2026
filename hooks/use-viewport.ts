'use client'
import * as React from 'react'

/** Tamanhos do desenho: celular até 700 px, tablet de 701 a 1100, computador acima. */
export type Viewport = 'mobile' | 'tablet' | 'desktop'

const QUERIES = ['(min-width: 701px)', '(min-width: 1101px)'] as const

function subscribe(onChange: () => void) {
  const lists = QUERIES.map((q) => window.matchMedia(q))
  for (const list of lists) list.addEventListener('change', onChange)
  return () => {
    for (const list of lists) list.removeEventListener('change', onChange)
  }
}

function read(): Viewport {
  const [fromTablet, fromDesktop] = QUERIES.map((q) => window.matchMedia(q).matches)
  if (fromDesktop) return 'desktop'
  return fromTablet ? 'tablet' : 'mobile'
}

/** No servidor não há janela: parte do computador e o CSS segura o primeiro desenho. */
export function useViewport(): Viewport {
  return React.useSyncExternalStore(subscribe, read, () => 'desktop' as const)
}
