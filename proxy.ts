// Proxy do Next 16 (antigo middleware). Só EXPERIÊNCIA DE USO, não autorização:
//  - renova a sessão do Supabase (grava os cookies novos na resposta);
//  - manda para /login quem abre página protegida sem sessão;
//  - manda para / quem já está logado e abre /login.
// Quem decide o que cada um vê é o banco (RLS) e o servidor (getActiveOrg, requirePermission).
import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { sessionForwardHeaders } from '@/lib/auth/forward-headers'
import { supabasePublicEnv } from '@/lib/supabase/env'

const PUBLIC_EXACT = new Set(['/login', '/login/recuperar', '/api/health'])
const PUBLIC_PREFIXES = ['/auth/']

function isPublic(pathname: string): boolean {
  return PUBLIC_EXACT.has(pathname) || PUBLIC_PREFIXES.some((p) => pathname.startsWith(p))
}

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request })
  const { url, anonKey } = supabasePublicEnv()

  const supabase = createServerClient(url, anonKey, {
    // A renovação da sessão regrava o aparelho dela: vai o do navegador, não o do servidor.
    global: {
      headers: sessionForwardHeaders(request.headers, process.env.TRUSTED_CLIENT_IP_HEADER),
    },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet, headers) => {
        for (const { name, value } of toSet) request.cookies.set(name, value)
        response = NextResponse.next({ request })
        for (const { name, value, options } of toSet) response.cookies.set(name, value, options)
        for (const [key, value] of Object.entries(headers ?? {})) response.headers.set(key, value)
      },
    },
  })

  // getUser confere o token no servidor de autenticação (e renova a sessão se precisar).
  const {
    data: { user },
  } = await supabase.auth.getUser()

  const { pathname, search } = request.nextUrl

  const redirectTo = (target: URL) => {
    const redirect = NextResponse.redirect(target)
    // Leva junto os cookies renovados da sessão.
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie)
    return redirect
  }

  if (!user && !isPublic(pathname)) {
    const target = request.nextUrl.clone()
    target.pathname = '/login'
    target.search = ''
    if (pathname !== '/') target.searchParams.set('next', `${pathname}${search}`)
    return redirectTo(target)
  }

  if (user && pathname === '/login') {
    const target = request.nextUrl.clone()
    target.pathname = '/'
    target.search = ''
    return redirectTo(target)
  }

  return response
}

export const config = {
  // Tudo, menos arquivos estáticos do Next e imagens.
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
}
