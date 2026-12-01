// Variáveis PÚBLICAS do Supabase (URL e chave anon). Podem ir para o navegador.
// A chave de serviço (SUPABASE_SERVICE_ROLE_KEY) fica só em lib/supabase/admin.ts.
export function supabasePublicEnv(): { url: string; anonKey: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anonKey) {
    throw new Error(
      'NEXT_PUBLIC_SUPABASE_URL e NEXT_PUBLIC_SUPABASE_ANON_KEY precisam estar configuradas',
    )
  }
  return { url, anonKey }
}
