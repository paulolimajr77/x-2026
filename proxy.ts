// Proxy do Next 16 (antigo middleware). Só EXPERIÊNCIA DE USO, não autorização:
//  - renova a sessão do Supabase (grava os cookies novos na resposta);
//  - manda para /login quem abre página protegida sem sessão;
//  - manda para / quem já está logado e abre /login;
//  - põe a CSP (só relatório) com um nonce novo a cada pedido (1.32-B).
// Quem decide o que cada um vê é o banco (RLS) e o servidor (getActiveOrg, requirePermission).
import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { sessionForwardHeaders } from '@/lib/auth/forward-headers'
import {
  buildCsp,
  CSP_HEADER,
  CSP_REPORT_PATH,
  newNonce,
  NONCE_HEADER,
} from '@/lib/security/headers'
import { sessionCookieOptions, withSessionCookieOptions } from '@/lib/supabase/cookie-options'
import { supabasePublicEnv } from '@/lib/supabase/env'

// /api/v1/auth/realtime-token e /api/v1/inbox/ e /api/v1/conversations/ (avisos ao vivo, 2.4n) conferem a sessão sozinhas e respondem
// 401 (sem desviar para /login). /notify-sw.js é o arquivo do aviso do navegador: o navegador o busca
// sem a página e ele não tem dado de ninguém.
const PUBLIC_EXACT = new Set([
  '/login',
  '/login/recuperar',
  '/api/health',
  '/api/v1/auth/realtime-token',
  '/notify-sw.js',
  CSP_REPORT_PATH,
])
// /c/<token>: o paciente completa o cadastro sem login (1.12); o que vale é o token.
// /api/webhooks/: webhook de canal, sem login; quem vale é o token da URL (2.1).
const PUBLIC_PREFIXES = [
  '/auth/',
  '/c/',
  '/api/webhooks/',
  '/api/v1/inbox/',
  '/api/v1/conversations/',
]

function isPublic(pathname: string): boolean {
  return PUBLIC_EXACT.has(pathname) || PUBLIC_PREFIXES.some((p) => pathname.startsWith(p))
}

export async function proxy(request: NextRequest) {
  const nonce = newNonce()
  const { url, anonKey } = supabasePublicEnv()
  const csp = buildCsp(nonce, {
    dev: process.env.NODE_ENV === 'development',
    appUrl: process.env.SITE_URL || request.nextUrl.origin,
    supabaseUrl: url,
  })
  // O Next lê o nonce do cabeçalho do PEDIDO (Content-Security-Policy ou o Report-Only) e o põe
  // nos scripts dele; x-nonce serve aos nossos scripts (RootAppearance).
  const next = () => {
    const requestHeaders = new Headers(request.headers)
    requestHeaders.set(NONCE_HEADER, nonce)
    requestHeaders.set(CSP_HEADER, csp)
    return NextResponse.next({ request: { headers: requestHeaders } })
  }
  const withCsp = (res: NextResponse) => {
    res.headers.set(CSP_HEADER, csp)
    return res
  }

  let response = next()

  const supabase = createServerClient(url, anonKey, {
    // Cookie de sessão HttpOnly, Secure e de 7 dias (1.32-A).
    cookieOptions: sessionCookieOptions(),
    // A renovação da sessão regrava o aparelho dela: vai o do navegador, não o do servidor.
    global: {
      headers: sessionForwardHeaders(request.headers, process.env.TRUSTED_CLIENT_IP_HEADER),
    },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet, headers) => {
        for (const { name, value } of toSet) request.cookies.set(name, value)
        response = next()
        for (const { name, value, options } of toSet)
          response.cookies.set(name, value, withSessionCookieOptions(options))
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
    return withCsp(redirect)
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

  return withCsp(response)
}

export const config = {
  // Tudo, menos arquivos estáticos do Next e imagens.
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
}
