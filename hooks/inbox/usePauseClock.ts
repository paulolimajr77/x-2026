'use client'
// Pausa com prazo que vence não grava nada no banco (nem evento de Realtime): a tela precisa de um
// "agora" que anda no fim da menor pausa futura das linhas que mostra.
import { useEffect, useRef, useState } from 'react'

// Com pausa em curso, redesenha a cada minuto: "amanhã" vira hora à meia-noite.
const TICK_MS = 60_000

export function usePauseClock(untils: (string | null)[], onExpire?: () => void): Date {
  const [now, setNow] = useState(() => Date.now())
  const expire = useRef(onExpire)
  useEffect(() => {
    expire.current = onExpire
  }, [onExpire])

  // Linhas novas: o "agora" de uma tela parada desde ontem não serve para elas.
  const key = untils.join()
  useEffect(() => {
    const timer = setTimeout(() => setNow(Date.now()), 0)
    return () => clearTimeout(timer)
  }, [key])

  const ahead = untils.map((u) => (u ? Date.parse(u) : NaN)).filter((ms) => ms > now)
  const next = ahead.length ? Math.min(...ahead) : null

  useEffect(() => {
    if (next === null) return
    let timer: ReturnType<typeof setTimeout>
    const arm = () => {
      const wait = Math.min(Math.max(next - Date.now(), 0) + 50, TICK_MS)
      timer = setTimeout(() => {
        const current = Date.now()
        setNow(current)
        if (current >= next) expire.current?.()
        else arm()
      }, wait)
    }
    arm()
    return () => clearTimeout(timer)
  }, [next])

  return new Date(now)
}
