'use client'
// Pausa com prazo que vence não grava nada no banco (nem evento de Realtime): a tela precisa de um
// "agora" que anda no fim da menor pausa futura das linhas que mostra.
import { useEffect, useRef, useState } from 'react'

// setTimeout guarda o prazo em 32 bits; e 24 h cobre qualquer virada de dia.
const MAX_WAIT_MS = 24 * 3_600_000

export function usePauseClock(untils: (string | null)[], onExpire?: () => void): Date {
  const [now, setNow] = useState(() => Date.now())
  const expire = useRef(onExpire)
  useEffect(() => {
    expire.current = onExpire
  }, [onExpire])

  const ahead = untils.map((u) => (u ? Date.parse(u) : NaN)).filter((ms) => ms > now)
  const next = ahead.length ? Math.min(...ahead) : null

  useEffect(() => {
    if (next === null) return
    const wait = Math.min(Math.max(next - Date.now(), 0) + 50, MAX_WAIT_MS)
    const timer = setTimeout(() => {
      const current = Date.now()
      setNow(current)
      if (current >= next) expire.current?.()
    }, wait)
    return () => clearTimeout(timer)
    // `now` rearma o timer quando o prazo é maior que o máximo.
  }, [next, now])

  return new Date(now)
}
