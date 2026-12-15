'use client'
// Releitura de segurança (porte de hooks/realtime/useRefetchDeSeguranca.ts do Deskcomm): cura o que
// o canal perdeu, conta a perda e não morre calada. Só com a aba visível, e na hora ao voltar.
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

export type Refetched = { changed: boolean; failed: boolean }

const MAX_WAIT_MS = 5 * 60_000

export function useSafetyRefetch({
  refetch,
  lastDelivery,
  intervalMs = 45_000,
}: {
  refetch: () => Promise<Refetched>
  lastDelivery: RefObject<number | null>
  intervalMs?: number
}): { divergences: number } {
  const [divergences, setDivergences] = useState(0)
  const failures = useRef(0)
  const running = useRef(false)
  const lastCheck = useRef<number | null>(null)
  const latest = useRef(refetch)
  useEffect(() => {
    latest.current = refetch
  }, [refetch])

  const check = useCallback(async () => {
    if (running.current) return
    running.current = true
    const result = await latest
      .current()
      .catch(() => ({ changed: false, failed: true }))
      .finally(() => {
        running.current = false
      })
    failures.current = result.failed ? failures.current + 1 : 0
    // Mudou e o canal não trouxe nada desde a última conferência = ele perdeu.
    const delivery = lastDelivery.current
    const delivered =
      delivery !== null && (lastCheck.current === null || delivery > lastCheck.current)
    lastCheck.current = Date.now()
    if (result.changed && !delivered) setDivergences((n) => n + 1)
  }, [lastDelivery])

  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    // Encadeado: com o servidor fora, a espera dobra em vez de martelar.
    const cycle = () => {
      const wait = Math.min(intervalMs * 2 ** Math.min(failures.current, 6), MAX_WAIT_MS)
      timer = setTimeout(async () => {
        if (document.visibilityState === 'visible') await check()
        if (alive) cycle()
      }, wait)
    }
    cycle()
    const onReturn = () => {
      if (document.visibilityState === 'visible') void check()
    }
    document.addEventListener('visibilitychange', onReturn)
    return () => {
      alive = false
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onReturn)
    }
  }, [check, intervalMs])

  return { divergences }
}
