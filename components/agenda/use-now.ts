'use client'
import { useEffect, useState } from 'react'

/**
 * O instante atual em ISO, atualizado a cada minuto. Nulo no servidor e no primeiro desenho do
 * navegador: os selos dependem do relógio e não podem divergir entre os dois lados.
 */
export function useNowIso(): string | null {
  const [now, setNow] = useState<string | null>(null)
  useEffect(() => {
    const tick = () => setNow(new Date().toISOString())
    tick()
    const id = setInterval(tick, 60_000)
    return () => clearInterval(id)
  }, [])
  return now
}
