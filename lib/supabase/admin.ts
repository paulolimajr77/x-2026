// SÓ SERVIDOR. Cliente com a chave de serviço (service_role): ignora a RLS.
// Uso restrito a funções de plataforma que o banco libera SÓ para service_role, como
// public.log_auth_event. Nunca use para ler ou escrever dado de clínica em nome do usuário:
// para isso existe o cliente com a sessão (lib/supabase/server.ts).
// `server-only` faz o build falhar se este arquivo for importado em código de cliente.
import 'server-only'
import { createClient } from '@supabase/supabase-js'
import type { AppSupabaseClient, Database } from './types'

/** `timeoutMs`: prazo por pedido (o worker não pode ficar preso numa consulta). */
export function createSupabaseAdminClient(timeoutMs?: number): AppSupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceRoleKey) {
    throw new Error(
      'NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY precisam estar configuradas',
    )
  }
  return createClient<Database>(url, serviceRoleKey, {
    ...(timeoutMs && {
      global: {
        fetch: (input: RequestInfo | URL, init?: RequestInit) =>
          fetch(input, { ...init, signal: AbortSignal.timeout(timeoutMs) }),
      },
    }),
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}
