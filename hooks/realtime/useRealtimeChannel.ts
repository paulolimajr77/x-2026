'use client'
// Um canal do Realtime (porte de hooks/realtime/useRealtimeChannel.ts do Deskcomm). O token não
// mora aqui: a callback `accessToken` de lib/supabase/browser.ts é a única fonte, e o primeiro join
// só sai depois de ela ter um token (canal anônimo responde SUBSCRIBED e não entrega nada).
import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { createClient, prepareRealtimeAuthentication } from '@/lib/supabase/browser'

export type RealtimeStatus = 'connecting' | 'subscribed' | 'channel_error' | 'timed_out' | 'closed'

const STATUS: Record<string, RealtimeStatus> = {
  SUBSCRIBED: 'subscribed',
  CHANNEL_ERROR: 'channel_error',
  TIMED_OUT: 'timed_out',
  CLOSED: 'closed',
}

export function useRealtimeChannel({
  name,
  postgresChanges,
  onChange,
  enabled = true,
}: {
  name: string
  postgresChanges: { event: 'INSERT' | 'UPDATE' | '*'; table: string; filter?: string }
  onChange: (payload: unknown) => void
  enabled?: boolean
}): {
  status: RealtimeStatus
  /** Ref, não valor: quem lê é um timer, fora do render. */
  lastDelivery: RefObject<number | null>
} {
  // Trocar quem trata o evento não reassina o canal (na reassinatura se perdem eventos).
  const handle = useRef(onChange)
  useEffect(() => {
    handle.current = onChange
  }, [onChange])
  const lastDelivery = useRef<number | null>(null)
  const [status, setStatus] = useState<RealtimeStatus>('connecting')
  // Sufixo por instância: o SDK reaproveitaria o canal de mesmo nome.
  const instance = useId()
  const { event, table, filter } = postgresChanges

  useEffect(() => {
    if (!enabled) return
    const supabase = createClient()
    const deliver = (payload: unknown) => {
      lastDelivery.current = Date.now()
      handle.current(payload)
    }
    // `active` é o canal vigente: o que sobrou de uma tentativa anterior é ignorado.
    let active: ReturnType<typeof supabase.channel> | null = null
    let cancelled = false
    let attempts = 0
    let retry: ReturnType<typeof setTimeout> | undefined

    // Canal NOVO a cada tentativa: o que entrou em erro responde SUBSCRIBED e nunca mais entrega.
    const scheduleRetry = () => {
      if (cancelled) return
      const wait = Math.min(30_000, 1_000 * 2 ** attempts)
      attempts++
      clearTimeout(retry)
      retry = setTimeout(() => {
        // Soltar ANTES de remover: num canal que não entrou, removeChannel chama o CLOSED na
        // hora, e ele armaria uma segunda retomada que derrubaria o canal já de pé.
        const old = active
        active = null
        if (old) void supabase.removeChannel(old)
        void connect()
      }, wait)
    }
    const connect = async () => {
      if (cancelled) return
      try {
        await prepareRealtimeAuthentication()
      } catch {
        if (cancelled) return
        setStatus('channel_error')
        scheduleRetry()
        return
      }
      if (cancelled) return
      const channel = supabase.channel(`${name}::${instance}#${attempts}`)
      channel.on(
        'postgres_changes',
        { event: event as '*', schema: 'public', table, ...(filter ? { filter } : {}) },
        deliver,
      )
      active = channel
      channel.subscribe((s) => {
        if (cancelled || active !== channel) return
        setStatus(STATUS[s] ?? 'connecting')
        if (s !== 'SUBSCRIBED') return scheduleRetry()
        // Voltou de uma queda: o que passou não chega sozinho. Quem escuta relê.
        if (attempts > 0) {
          attempts = 0
          deliver({ type: 'resubscribed' })
        }
      })
    }
    void connect()

    return () => {
      cancelled = true
      clearTimeout(retry)
      if (active) void supabase.removeChannel(active)
      active = null
    }
  }, [name, enabled, instance, event, table, filter])

  return { status: enabled ? status : 'closed', lastDelivery }
}
