'use client'
import { useViewport } from './use-viewport'

/** Usado pelo menu lateral do shadcn/ui: celular = até 700 px, como no desenho. */
export function useIsMobile() {
  return useViewport() === 'mobile'
}
