'use client'
import { useEffect, useState } from 'react'
import { createReloader } from '@/lib/inbox/reload'

/** Um `createReloader` que dura o que a tela dura e chama sempre a função mais nova. */
export function useReloader<T>(run: () => Promise<T>, windowMs: number) {
  const [reloader] = useState(() => createReloader(run, windowMs))
  useEffect(() => {
    reloader.use(run)
  }, [reloader, run])
  useEffect(() => () => reloader.cancel(), [reloader])
  return reloader
}
