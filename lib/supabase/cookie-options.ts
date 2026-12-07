// Opções do cookie de sessão do Supabase (1.32-A). O padrão do @supabase/ssr grava o cookie sem
// HttpOnly e com 400 dias: aqui ele fica invisível ao JavaScript do navegador (HttpOnly), só vai
// por HTTPS (Secure; a exceção é o desenvolvimento em http://localhost) e dura 7 dias, o mesmo
// prazo de "sessão expira após 7 dias sem uso" (desenho §44; GOTRUE_SESSIONS_INACTIVITY_TIMEOUT).
// Usado pelos DOIS que gravam o cookie: lib/supabase/server.ts e proxy.ts.

export const SESSION_COOKIE_MAX_AGE = 7 * 24 * 60 * 60

export type SessionCookieOptions = {
  httpOnly: true
  secure: boolean
  sameSite: 'lax'
  path: '/'
  maxAge: number
}

function isPlainHttpLocalhost(siteUrl: string | undefined): boolean {
  if (!siteUrl) return false
  try {
    const url = new URL(siteUrl)
    return (
      url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
    )
  } catch {
    return false
  }
}

export function sessionCookieOptions(
  siteUrl: string | undefined = process.env.SITE_URL || process.env.NEXT_PUBLIC_SITE_URL,
): SessionCookieOptions {
  return {
    httpOnly: true,
    secure: !isPlainHttpLocalhost(siteUrl),
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_COOKIE_MAX_AGE,
  }
}

/**
 * Opções finais de UM cookie de sessão na hora de gravar. O @supabase/ssr 0.12 põe maxAge de 400
 * dias por cima do cookieOptions; aqui valem as opções seguras, e só o apagar (maxAge 0) passa.
 */
export function withSessionCookieOptions(
  libOptions: { maxAge?: number; [option: string]: unknown } | undefined,
  siteUrl?: string,
): SessionCookieOptions {
  const safe = siteUrl === undefined ? sessionCookieOptions() : sessionCookieOptions(siteUrl)
  return libOptions?.maxAge === 0 ? { ...safe, maxAge: 0 } : safe
}
