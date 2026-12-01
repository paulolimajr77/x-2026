// Cliente do Supabase para o NAVEGADOR (componentes de cliente). Só a chave anon pública:
// tudo passa pela RLS. A chave de serviço nunca chega aqui (ver lib/supabase/admin.ts).
import { createBrowserClient } from '@supabase/ssr'
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabasePublicEnv } from './env'

export function createSupabaseBrowserClient(): SupabaseClient {
  const { url, anonKey } = supabasePublicEnv()
  return createBrowserClient(url, anonKey)
}
