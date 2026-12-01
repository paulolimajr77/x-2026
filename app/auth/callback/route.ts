// Volta do Google (OAuth com PKCE). Troca o código pela sessão, registra o login e segue
// para `next` — só caminho relativo da própria aplicação (safeNextPath: sem open redirect).
// Cadastro aberto está desligado no Supabase: conta Google sem usuário já criado volta do
// Supabase com ?error=... e cai em /login?error=oauth.
import { NextResponse, type NextRequest } from 'next/server'
import { authForwardHeaders } from '@/lib/auth/client-ip'
import { logAuthEvent } from '@/lib/auth/events'
import { canonicalOrigin } from '@/lib/auth/origin'
import { safeNextPath } from '@/lib/auth/redirect'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl
  const code = searchParams.get('code')
  const next = safeNextPath(searchParams.get('next'))
  const failure = () => NextResponse.redirect(new URL('/login?error=oauth', canonicalOrigin()))

  if (!code || searchParams.has('error')) return failure()

  const supabase = await createSupabaseServerClient({ headers: await authForwardHeaders() })
  const { data, error } = await supabase.auth.exchangeCodeForSession(code)
  if (error || !data.user) return failure()

  try {
    await logAuthEvent('login', { userId: data.user.id, provider: 'google' })
  } catch (err) {
    // Lei 3: sem registro, a sessão não fica aberta.
    console.error(err instanceof Error ? err.message : 'falha ao registrar login')
    await supabase.auth.signOut()
    return failure()
  }

  return NextResponse.redirect(new URL(next, canonicalOrigin()))
}
