// Cliente do Supabase NO NAVEGADOR, só para o Realtime (porte do Deskcomm). Proibido usá-lo para
// dado ou sessão (`from`, `rpc`, `auth`, `storage`): a trava tests/unit/no-browser-supabase.test.ts
// reprova. O cookie de sessão é HttpOnly, então o token vem da rota /api/v1/auth/realtime-token.
//
// Quem diz ao socket qual é o token é a callback `realtime.accessToken`. Sem ela o supabase-js cai
// na chave anon: o canal responde SUBSCRIBED e não entrega nada. `setAuth()` sozinho não serve: a
// callback vence o token manual e o heartbeat a chama de novo (é o que renova o token de 1 h).
import { createBrowserClient } from '@supabase/ssr'
import { supabasePublicEnv } from './env'
import type { AppSupabaseClient, Database } from './types'

const RENEW_MARGIN_MS = 60_000

let client: AppSupabaseClient | null = null
let cached: { token: string; expiresAt: number } | null = null
let inFlight: Promise<string | null> | null = null
let authEpoch = 0

/** Troca de clínica ou de pessoa: invalida o cache e as respostas ainda em voo. */
export function resetRealtimeAuthentication(): void {
  authEpoch++
  cached = null
  inFlight = null
}

/** Sair da caixa ou trocar de clínica: o SDK guarda o último token, então os canais caem junto. */
export function closeRealtime(): void {
  resetRealtimeAuthentication()
  void client?.removeAllChannels()
}

async function fetchToken(epoch: number): Promise<string | null> {
  try {
    const res = await fetch('/api/v1/auth/realtime-token', { credentials: 'include' })
    if (!res.ok) return null
    const body = (await res.json()) as {
      data?: { access_token?: string; expires_at?: number | null }
    }
    const token = body.data?.access_token
    if (epoch !== authEpoch || !token) return null
    // `expires_at` vem em segundos; sem ele, a próxima pergunta revalida.
    cached = { token, expiresAt: (body.data?.expires_at ?? 0) * 1000 }
    return token
  } catch {
    return null
  } finally {
    // A falha nunca fica guardada: só o token bom, com prazo.
    if (epoch === authEpoch) inFlight = null
  }
}

/** Token em cache enquanto faltar mais de 60 s; N canais juntos fazem uma requisição só. */
async function realtimeToken(): Promise<string | null> {
  if (cached && Date.now() < cached.expiresAt - RENEW_MARGIN_MS) return cached.token
  inFlight ??= fetchToken(authEpoch)
  return inFlight
}

/** O primeiro join pode sair antes de a callback resolver: quem assina espera isto. */
export async function prepareRealtimeAuthentication(): Promise<void> {
  const epoch = authEpoch
  const token = await realtimeToken()
  if (!token || epoch !== authEpoch) throw new Error('realtime_auth_unavailable')
  await createClient().realtime.setAuth(token)
  if (epoch !== authEpoch) throw new Error('realtime_context_changed')
}

export function createClient(): AppSupabaseClient {
  if (client) return client
  const { url, anonKey } = supabasePublicEnv()
  client = createBrowserClient<Database>(url, anonKey, {
    realtime: {
      // Lançar (em vez de devolver null) impede o SDK de rebaixar o canal a anônimo.
      accessToken: async () => {
        const token = await realtimeToken()
        if (!token) throw new Error('realtime_token_unavailable')
        return token
      },
    },
  })
  return client
}
