// O token que o socket do Realtime precisa (porte do Deskcomm, decisão A do dono, 14/12).
//
// O cookie de sessão é HttpOnly, então o supabase-js do navegador não vê a sessão e assinaria os
// canais como anônimo: o canal responde "ok" e a RLS nunca entrega nada. A sessão continua no
// cookie; aqui sai só o access_token, para a memória da página (nunca storage).
//
// NÃO ESTENDA ESTA ROTA. Ela existe para UM consumidor: o socket do Realtime. Precisa de outro dado
// no navegador? A resposta é uma rota no servidor, não um campo aqui.
import { createSupabaseServerClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

// O corpo de sucesso É um token de sessão: um 200 em cache entregaria o de um usuário a outro.
const NO_STORE = { 'cache-control': 'no-store, max-age=0' }

const refuse = (error: string, status: number) =>
  Response.json({ error }, { status, headers: NO_STORE })

export async function GET(request: Request): Promise<Response> {
  const site = request.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin') return refuse('forbidden', 403)

  const supabase = await createSupabaseServerClient()
  // getUser() confere o token no servidor de autenticação: é ele que autoriza a resposta.
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser()
  if (error || !user) return refuse('unauthenticated', 401)

  // getSession() não autentica (o getUser acima já fez): só lê o token que o cookie guarda.
  const {
    data: { session },
  } = await supabase.auth.getSession()
  if (!session?.access_token) return refuse('unauthenticated', 401)

  return Response.json(
    { data: { access_token: session.access_token, expires_at: session.expires_at ?? null } },
    { headers: NO_STORE },
  )
}
